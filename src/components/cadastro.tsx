"use client";

import { plural } from "@/lib/util";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { avisoCep, avisoDocumento, formatarDocumento, mascaraCep, mascaraTelefone, soDigitos, tipoDocumento } from "@/lib/formatos";

/** WhatsApp com máscara brasileira enquanto digita. */
export function CampoTelefone({ name = "telefone", defaultValue, autoFocus, rotulo = "WhatsApp" }: {
  name?: string; defaultValue?: string | null; autoFocus?: boolean; rotulo?: string;
}) {
  const [v, setV] = useState(mascaraTelefone(defaultValue ?? "") || (defaultValue ?? ""));
  return (
    <label>{rotulo}
      <input name={name} value={v} onChange={(e) => setV(mascaraTelefone(e.target.value))} inputMode="tel"
        placeholder="(27) 99999-9999" size={16} autoFocus={autoFocus} aria-label={rotulo} />
    </label>
  );
}

/** CPF/CNPJ (aceita o CNPJ com letras) com o mesmo aviso de todas as telas. */
export function CampoDocumento({ name = "documento", defaultValue, rotulo = "CPF/CNPJ", size = 18 }: {
  name?: string; defaultValue?: string | null; rotulo?: string; size?: number;
}) {
  const [v, setV] = useState(defaultValue ? formatarDocumento(defaultValue) : "");
  const tipo = tipoDocumento(v);
  const aviso = tipo ? null : avisoDocumento(v);
  return (
    <label><span className="nq">{rotulo}{tipo && <span className="pos" style={{ fontWeight: 600 }} title={`${tipo.toUpperCase()} válido`}> ✓ válido</span>}</span>
      <input name={name} value={v} onChange={(e) => setV(e.target.value.toUpperCase())} size={size} maxLength={20}
        autoCapitalize="characters" spellCheck={false} aria-invalid={!!v && !tipo} />
      {aviso && <span className="neg" style={{ fontSize: 13 }}>{aviso}</span>}
    </label>
  );
}

type Endereco = { cep?: string | null; logradouro?: string | null; numero?: string | null; complemento?: string | null;
  bairro?: string | null; municipio?: string | null; uf?: string | null; municipio_ibge?: string | null };

/** Endereço com busca pelo CEP (ViaCEP, chamado pelo navegador). Tudo continua editável. */
export function CamposEndereco({ inicial }: { inicial?: Endereco }) {
  const [e, setE] = useState<Endereco>({ ...inicial, cep: mascaraCep(inicial?.cep ?? "") });
  const [busca, setBusca] = useState<string | null>(null);
  const ultimo = useRef("");
  const set = (k: keyof Endereco) => (ev: React.ChangeEvent<HTMLInputElement>) => setE((x) => ({ ...x, [k]: ev.target.value }));

  async function buscar(cep: string) {
    const d = soDigitos(cep);
    if (d.length !== 8 || d === ultimo.current) return;
    ultimo.current = d;
    setBusca("buscando…");
    try {
      const r = await fetch(`https://viacep.com.br/ws/${d}/json/`);
      const j = await r.json();
      if (j.erro) { setBusca("CEP não encontrado: preencha à mão."); return; }
      setE((x) => ({ ...x, logradouro: j.logradouro || x.logradouro, bairro: j.bairro || x.bairro, municipio: j.localidade || x.municipio,
        uf: j.uf || x.uf, municipio_ibge: j.ibge || x.municipio_ibge, complemento: x.complemento || j.complemento || "" }));
      setBusca(null);
    } catch {
      setBusca("Não consegui buscar o CEP agora: preencha à mão.");
    }
  }

  return (
    <>
      <label>CEP
        <input name="cep" value={e.cep ?? ""} size={10} inputMode="numeric" placeholder="00000-000"
          onChange={(ev) => { const v = mascaraCep(ev.target.value); setE((x) => ({ ...x, cep: v })); buscar(v); }} />
        {busca && <span className="muted" style={{ fontSize: 13 }}>{busca}</span>}
        {!busca && avisoCep(e.cep) && <span className="neg" style={{ fontSize: 13 }}>{avisoCep(e.cep)}</span>}
      </label>
      <label style={{ flex: 2, minWidth: 200 }}>Logradouro<input name="logradouro" value={e.logradouro ?? ""} onChange={set("logradouro")} /></label>
      <label>Número<input name="numero" value={e.numero ?? ""} onChange={set("numero")} size={6} /></label>
      <label>Complemento<input name="complemento" value={e.complemento ?? ""} onChange={set("complemento")} size={12} /></label>
      <label>Bairro<input name="bairro" value={e.bairro ?? ""} onChange={set("bairro")} size={16} /></label>
      <label>Município<input name="municipio" value={e.municipio ?? ""} onChange={set("municipio")} size={16} /></label>
      <label>UF<input name="uf" value={e.uf ?? ""} onChange={(ev) => setE((x) => ({ ...x, uf: ev.target.value.toUpperCase().slice(0, 2) }))} size={3} /></label>
      <label title="Código IBGE do município (vem pelo CEP)">Cód. IBGE<input name="municipio_ibge" value={e.municipio_ibge ?? ""} onChange={set("municipio_ibge")} size={8} inputMode="numeric" /></label>
    </>
  );
}

/** Caixa "marcar todos" da edição em lote: marca/desmarca as caixas `ids` do formulário e mostra quantas estão marcadas. */
export function MarcarTodos({ form }: { form: string }) {
  const [n, setN] = useState(0);
  const [todos, setTodos] = useState(false);
  useEffect(() => {
    const f = document.getElementById(form);
    if (!f) return;
    const contar = () => {
      const cs = Array.from(f.querySelectorAll<HTMLInputElement>("input[name=ids]"));
      const m = cs.filter((c) => c.checked).length;
      setN(m); setTodos(cs.length > 0 && m === cs.length);
    };
    f.addEventListener("change", contar);
    return () => f.removeEventListener("change", contar);
  }, [form]);
  return (
    <label style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <input type="checkbox" checked={todos} onChange={(e) => {
        const f = document.getElementById(form);
        f?.querySelectorAll<HTMLInputElement>("input[name=ids]").forEach((c) => (c.checked = e.target.checked));
        f?.dispatchEvent(new Event("change"));
      }} />
      <span>{n ? `${plural(n, "selecionado")}` : "Marcar todos"}</span>
    </label>
  );
}

/** Horas/mês editáveis na própria linha: salva ao sair do campo ou com Enter. */
export function CampoHoras({ id, valor, estimado, nome, salvar }: {
  id: number; valor: number | null; estimado: number | null; nome: string;
  salvar: (id: number, valor: string) => Promise<{ ok: boolean; erro?: string }>;
}) {
  const inicial = valor === null ? "" : String(valor).replace(".", ",");
  const [v, setV] = useState(inicial);
  const [salvo, setSalvo] = useState(inicial);
  const [estado, setEstado] = useState<"" | "ok" | "erro">("");
  const [pend, start] = useTransition();
  const router = useRouter();
  function gravar() {
    if (v.trim() === salvo.trim()) return;
    start(async () => {
      const r = await salvar(id, v);
      if (r.ok) { setSalvo(v); setEstado("ok"); router.refresh(); setTimeout(() => setEstado(""), 1500); }
      else { setEstado("erro"); }
    });
  }
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <input value={v} onChange={(e) => { setV(e.target.value); setEstado(""); }} onBlur={gravar}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); gravar(); } if (e.key === "Escape") setV(salvo); }}
        inputMode="decimal" placeholder={estimado ? String(estimado).replace(".", ",") : "h"} aria-label={`Horas por mês de ${nome}`}
        aria-invalid={estado === "erro"} style={{ width: 64, textAlign: "right" }} disabled={pend} />
      <span style={{ width: 14, fontSize: 13 }} className={estado === "erro" ? "neg" : "pos"} aria-live="polite">
        {pend ? "…" : estado === "ok" ? "✓" : estado === "erro" ? "!" : ""}
      </span>
    </span>
  );
}
