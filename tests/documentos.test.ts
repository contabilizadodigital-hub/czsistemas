import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  avisoCep, avisoDocumento, cepValido, cnpjValido, cpfValido, dvCnpj, formatarDocumento, normalizarDocumento, tipoDocumento,
} from "../src/lib/formatos.ts";
import { idDps } from "../src/lib/nfse/dps.ts";

// Exemplo oficial da Receita/Serpro para o CNPJ alfanumérico
const ALFA = "12.ABC.345/01DE-35";

test("CNPJ alfanumérico: exemplo oficial, DV e normalização", () => {
  assert.equal(normalizarDocumento(" 12.abc.345/01de-35 "), "12ABC34501DE35");
  assert.equal(dvCnpj("12ABC34501DE"), "35");
  assert.ok(cnpjValido(ALFA));
  assert.equal(tipoDocumento(ALFA), "cnpj");
  assert.equal(formatarDocumento("12abc34501de35"), ALFA);
  assert.ok(!cnpjValido("12.ABC.345/01DE-36"), "DV errado");
  assert.ok(!cnpjValido("12.ABC.345/01DE-3A"), "DV com letra");
  assert.ok(!cnpjValido("AAAAAAAAAAAAAA"));
});

test("CNPJ numérico e CPF continuam iguais", () => {
  assert.ok(cnpjValido("11.222.333/0001-81"));
  assert.ok(!cnpjValido("11.222.333/0001-82"));
  assert.ok(!cnpjValido("00000000000000"));
  assert.ok(cpfValido("529.982.247-25"));
  assert.ok(!cpfValido("529.982.247-26"));
  assert.ok(!cpfValido("111.111.111-11"));
  assert.ok(!cpfValido("52998224A25"), "CPF não tem letra");
  assert.equal(formatarDocumento("52998224725"), "529.982.247-25");
  assert.equal(formatarDocumento("11222333000181"), "11.222.333/0001-81");
});

test("mensagem única de CPF/CNPJ e CEP", () => {
  assert.equal(avisoDocumento(""), null);
  assert.equal(avisoDocumento(ALFA), null);
  assert.equal(avisoDocumento("529.982"), "CPF/CNPJ incompleto");
  assert.equal(avisoDocumento("12.ABC.345/01"), "CPF/CNPJ incompleto");
  assert.equal(avisoDocumento("529.982.247-26"), "CPF/CNPJ não confere. Confira o número.");
  assert.equal(avisoDocumento("12.ABC.345/01DE-36"), "CPF/CNPJ não confere. Confira o número.");
  assert.ok(cepValido("29100-000"));
  assert.ok(!cepValido("00000-000"));
  assert.equal(avisoCep(""), null);
  assert.equal(avisoCep("2910"), "CEP deve ter 8 números");
});

test("Id da DPS com CNPJ alfanumérico segue o padrão do XSD oficial", () => {
  const id = idDps("3205309", ALFA, "1", 7);
  assert.match(id, /^DPS[0-9]{7}(1[0-9]{14}|2[0-9A-Z]{14})[0-9]{20}$/);
  assert.match(idDps("3205309", "529.982.247-25", "1", 7), /^DPS[0-9]{7}1[0-9]{14}[0-9]{20}$/);
});

test("PHP do Portal dá as mesmas respostas que a Central", () => {
  const casos = [ALFA, "12.ABC.345/01DE-36", "11.222.333/0001-81", "529.982.247-25", "529.982.247-26", "529.982", "12abc34501de35", "", "111.111.111-11"];
  const ceps = ["29100-000", "2910", "", "00000000"];
  const script = `require 'site/api/documentos-br.php';
    $c = json_decode($argv[1], true); $e = json_decode($argv[2], true); $r = [];
    foreach ($c as $v) $r[] = [doc_tipo($v), doc_aviso($v), doc_formatar($v), doc_normalizar($v)];
    foreach ($e as $v) $r[] = cep_aviso($v);
    echo json_encode($r, JSON_UNESCAPED_UNICODE);`;
  const saida = JSON.parse(execFileSync("php", ["-r", script, JSON.stringify(casos), JSON.stringify(ceps)], { encoding: "utf8" }));
  const esperado = [
    ...casos.map((v) => [tipoDocumento(v), avisoDocumento(v), formatarDocumento(v), normalizarDocumento(v)]),
    ...ceps.map((v) => avisoCep(v)),
  ];
  assert.deepEqual(saida, esperado);
  assert.equal(execFileSync("php", ["-r", "require 'site/api/documentos-br.php'; echo doc_dv_cnpj('12ABC34501DE');"], { encoding: "utf8" }), "35");
});
