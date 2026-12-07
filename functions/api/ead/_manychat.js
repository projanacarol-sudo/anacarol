/**
 * _manychat.js — integração direta com a API oficial do ManyChat.
 *
 * Mesma lógica usada no painel do William Sanches: cria o contato de
 * WhatsApp com opt-in, normaliza o telefone pro padrão do ManyChat
 * (dígitos com DDI 55, sem '+'), guarda o número num campo-espelho e
 * aplica uma tag de disparo — que é o que faz o fluxo do WhatsApp sair.
 *
 * Três regras da API do ManyChat que não são óbvias:
 *  1. Criar contato de WhatsApp por API vem BLOQUEADO por padrão
 *     ("Permission denied to import wa_id"). O suporte libera por ticket.
 *  2. Contato criado pelo canal WhatsApp não é achado pela busca padrão;
 *     por isso mantemos um campo-espelho com o número e buscamos por ele.
 *  3. sendFlow só funciona em contato ATIVO. Contato novo (criado por
 *     API, que nunca respondeu) está inativo — a mensagem tem que sair
 *     por automação com gatilho de TAG, não pela API. Daí a tag.
 */
const MANYCHAT_API = "https://api.manychat.com/fb";

/** O ManyChat quer o número só com dígitos, DDI incluso e sem o '+'. */
export function foneManychat(fone) {
  const d = String(fone || "").replace(/\D/g, "");
  if (!d) return "";
  return d.startsWith("55") ? d : `55${d}`;
}

/** Junta o motivo real do erro, que o ManyChat espalha em vários campos. */
function motivoManychat(r) {
  const partes = [];
  if (r?.message) partes.push(String(r.message));
  const d = r?.details;
  if (Array.isArray(d?.messages)) {
    for (const m of d.messages) partes.push(`${m.field || ""}: ${m.message || ""}`.trim());
  } else if (d?.messages && typeof d.messages === "object") {
    for (const [campo, msg] of Object.entries(d.messages)) partes.push(`${campo}: ${JSON.stringify(msg)}`);
  } else if (typeof d === "string") {
    partes.push(d);
  }
  return partes.filter(Boolean).join(" | ") || `http ${r?.http ?? "?"}`;
}

async function manychatChamar(caminho, token, corpo, metodo = "POST") {
  const cab = {
    accept: "application/json",
    Authorization: `Bearer ${String(token).replace(/^Bearer\s+/i, "")}`,
  };
  let url = `${MANYCHAT_API}${caminho}`;
  let opc = { method: metodo, headers: cab };
  if (metodo === "GET") {
    url += "?" + new URLSearchParams(corpo);
  } else {
    cab["Content-Type"] = "application/json";
    opc = { method: metodo, headers: cab, body: JSON.stringify(corpo) };
  }
  try {
    const r = await fetch(url, opc);
    const d = await r.json().catch(() => ({}));
    return { http: r.status, ...d };
  } catch (e) {
    return { http: 0, status: "error", message: String(e?.message || e) };
  }
}

/**
 * Descobre o ID do campo-espelho a partir do NOME (quando o Field ID não
 * foi informado). A busca por campo personalizado no ManyChat exige o ID,
 * não o nome — então resolvemos aqui, uma vez, antes do disparo.
 */
export async function resolverFieldId(cfg){
  if(cfg.field_id || !cfg.campo_telefone || !cfg.token) return cfg.field_id || "";
  try{
    const r = await manychatChamar("/page/getCustomFields", cfg.token, {}, "GET");
    const list = r && r.data;
    if(Array.isArray(list)){
      const alvo = String(cfg.campo_telefone).trim().toLowerCase();
      const f = list.find(x => String(x.name||"").trim().toLowerCase() === alvo);
      if(f && f.id != null) return String(f.id);
    }
  }catch(e){}
  return "";
}

/**
 * Cria/encontra o contato no ManyChat, grava o campo-espelho e aplica a
 * tag de disparo. Opcionalmente tenta o sendFlow (quando o contato já
 * está ativo). Retorna um objeto com o que deu certo e os avisos.
 *
 * cfg = { token, tag, field_id, campo_telefone, flow_ns }
 */
export async function enviarManychat(lead, cfg) {
  const token = cfg?.token || "";
  if (!token) return { ok: false, erro: "token do ManyChat nao configurado" };

  const fone = foneManychat(lead.telefone || lead.phone);
  if (!fone) return { ok: false, erro: "lead sem telefone" };

  const nome = String(lead.nome || lead.name || "").trim();
  const partes = nome.split(/\s+/).filter(Boolean);
  const primeiro = partes[0] || "Aluno";
  const ultimo = partes.length > 1 ? partes.slice(1).join(" ") : "";

  const passos = [];
  let id = "";
  let jaExistia = false;

  // ---- 1. procurar antes de criar
  if (cfg?.field_id) {
    const achado = await manychatChamar("/subscriber/findByCustomField", token,
      { field_id: String(cfg.field_id), field_value: fone }, "GET");
    const lista = achado?.data;
    if (Array.isArray(lista) && lista[0]?.id) id = String(lista[0].id);
    else if (lista?.id) id = String(lista.id);
    passos.push(`busca campo ${cfg.field_id}: ${id ? "achou" : "vazio"}`);
  }
  if (!id) {
    const achado = await manychatChamar("/subscriber/findBySystemField", token, { phone: fone }, "GET");
    const lista = achado?.data;
    if (Array.isArray(lista) && lista[0]?.id) id = String(lista[0].id);
    else if (lista?.id) id = String(lista.id);
    passos.push(`busca phone: ${id ? "achou" : "vazio"}`);
  }
  jaExistia = !!id;

  // ---- 2. criar, se não achou
  if (!id) {
    // Para WhatsApp o mínimo é first_name, whatsapp_phone e consent_phrase.
    // O optin_whatsapp é o que faz o contato nascer ATIVO/consentido — sem
    // ele, nem o gatilho de "novo contato" dispara.
    const corpo = {
      first_name: primeiro,
      whatsapp_phone: fone,
      optin_whatsapp: true,
      has_opt_in_sms: true,
      consent_phrase: "aceitou receber mensagens na inscricao do curso Silencio que Grita",
    };
    if (ultimo) corpo.last_name = ultimo;
    if (lead.email) { corpo.email = String(lead.email); corpo.has_opt_in_email = true; }

    let criado = await manychatChamar("/subscriber/createSubscriber", token, corpo);

    const jaExiste = JSON.stringify(criado?.details || criado?.message || "").includes("already exists");
    if (!criado?.data?.id && jaExiste) {
      const achado = await manychatChamar("/subscriber/findBySystemField", token, { phone: fone }, "GET").catch(() => null);
      if (achado?.data?.id) {
        criado = achado;
      } else {
        // o ManyChat às vezes guarda sem o nono dígito
        const semNono = fone.replace(/^(\d{4})9(\d{8})$/, "$1$2");
        if (semNono !== fone) {
          const outro = await manychatChamar("/subscriber/findBySystemField", token, { phone: semNono }, "GET").catch(() => null);
          if (outro?.data?.id) criado = outro;
        }
      }
    }

    if (criado?.data?.id) {
      id = String(criado.data.id);
      passos.push("contato criado");
    } else {
      const motivo = motivoManychat(criado);
      const bloqueado = /permission denied|import/i.test(motivo);
      const invalido = JSON.stringify(criado?.details || "").includes("not a valid WhatsApp");
      if (invalido) return { ok: false, telefone_invalido: true, telefone: fone, erro: `numero sem WhatsApp: ${fone}`, passos };
      return {
        ok: false,
        erro: bloqueado
          ? `${motivo} — a criacao de contato por API esta bloqueada nesta conta. `
            + 'Abra um ticket em help.manychat.com pedindo para habilitar "import contacts via API".'
          : motivo,
        enviado: corpo, resposta: criado, passos,
      };
    }
  }

  const resultado = { ok: true, subscriber_id: id, criado: !jaExistia, passos };

  // ---- 3. campo-espelho com o número (permite achar o contato depois)
  if (cfg?.campo_telefone) {
    await manychatChamar("/subscriber/setCustomFieldByName", token, {
      subscriber_id: id, field_name: cfg.campo_telefone, field_value: fone,
    });
  }

  // ---- 4. tag de disparo (sempre aplica: alcança contato novo e antigo)
  const tagUsar = cfg?.tag || "Aluno EAD SQG";
  if (tagUsar) {
    let tag = await manychatChamar("/subscriber/addTagByName", token, { subscriber_id: id, tag_name: tagUsar });
    if (tag?.status !== "success") {
      await manychatChamar("/page/createTag", token, { name: tagUsar });
      tag = await manychatChamar("/subscriber/addTagByName", token, { subscriber_id: id, tag_name: tagUsar });
    }
    // contato que já existia: remove e reaplica pra o gatilho disparar de novo
    if (jaExistia && tag?.status === "success") {
      await manychatChamar("/subscriber/removeTagByName", token, { subscriber_id: id, tag_name: tagUsar });
      tag = await manychatChamar("/subscriber/addTagByName", token, { subscriber_id: id, tag_name: tagUsar });
    }
    resultado.tag_aplicada = tag?.status === "success";
    resultado.tag = tagUsar;
    if (!resultado.tag_aplicada) resultado.aviso_tag = motivoManychat(tag);
    passos.push(`tag ${tagUsar}: ${resultado.tag_aplicada ? "ok" : "falhou"}`);
  }

  // ---- 5. fluxo direto, quando configurado (só em contato ativo)
  if (cfg?.flow_ns) {
    const fluxo = await manychatChamar("/sending/sendFlow", token, { subscriber_id: id, flow_ns: cfg.flow_ns });
    resultado.fluxo_disparado = fluxo?.status === "success";
    if (!resultado.fluxo_disparado) {
      const motivo = motivoManychat(fluxo);
      resultado.aviso_fluxo = /not active/i.test(motivo)
        ? `${motivo} — a tag "${tagUsar}" foi aplicada; deixe a automacao do ManyChat disparar por ela.`
        : motivo;
    }
    passos.push(`fluxo: ${resultado.fluxo_disparado ? "ok" : "falhou"}`);
  }

  return resultado;
}
