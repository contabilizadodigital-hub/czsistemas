import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { crc16, gerarPix, lerPix, normalizarChavePix } from "../src/lib/pix.ts";

// Exemplo oficial do Manual de Padrões para Iniciação do Pix (chave aleatória, sem valor).
const OFICIAL = "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D";
// Exemplo do Manual do BR Code: GUI em maiúsculas, valor 123.45, outro arranjo no ID 27.
const BRCODE = "00020104141234567890123426580014BR.GOV.BCB.PIX0136123e4567-e12b-12d1-a456-42665544000027300012BR.COM.OUTRO011001234567895204000053039865406123.455802BR5917NOME DO RECEBEDOR6008BRASILIA61087007490062190515RP12345678-201980390012BR.COM.OUTRO01190123.ABCD.3456.WXYZ6304AD38";

test("pix: gera igual ao exemplo oficial do Banco Central", () => {
  assert.equal(gerarPix({ chave: "123e4567-e12b-12d1-a456-426655440000", nome: "Fulano de Tal", cidade: "BRASILIA" }), OFICIAL);
  assert.equal(crc16(OFICIAL.slice(0, -4)), "1D3D");
});

test("pix: lê o exemplo oficial e o do BR Code (GUI em maiúsculas)", () => {
  const a = lerPix(OFICIAL);
  assert.equal(a.ok, true, a.problemas.join("; "));
  assert.equal(a.chave, "123e4567-e12b-12d1-a456-426655440000");
  assert.equal(a.tipo, "estatico");
  assert.equal(a.valorCentavos, null);
  const b = lerPix(BRCODE);
  assert.equal(b.chave, "123e4567-e12b-12d1-a456-426655440000");
  assert.equal(b.valorCentavos, 12345);
  assert.equal(b.nome, "NOME DO RECEBEDOR");
  // o manual do Pix pede txid só com letras e números no estático; o exemplo genérico do BR Code tem hífen
  assert.deepEqual(b.problemas, ["txid do Pix estático só pode ter letras e números (até 25)"]);
});

test("pix: código alterado ou cortado não confere", () => {
  const alterado = OFICIAL.replace("Fulano", "Fulana");
  assert.match(lerPix(alterado).problemas.join(), /CRC não bate/);
  assert.match(lerPix(OFICIAL.slice(0, 60)).problemas.join(), /estrutura quebrada/);
  assert.match(lerPix("00020101021226PIXINTER").problemas.join(), /não confere/);
  assert.equal(lerPix("").ok, false);
});

test("pix: valor, txid e acentos", () => {
  const c = gerarPix({ chave: "fulano@exemplo.com", nome: "José da Conceição", cidade: "Vitória", valorCentavos: 150050, txid: "FAT-2026/12" });
  const l = lerPix(c);
  assert.equal(l.ok, true, l.problemas.join("; "));
  assert.equal(l.valorCentavos, 150050);
  assert.match(c, /5407150\d\.50/);
  assert.equal(l.nome, "Jose da Conceicao");
  assert.equal(l.cidade, "Vitoria");
  assert.equal(l.txid, "FAT202612");
});

test("pix: chave no formato do DICT", () => {
  assert.deepEqual(normalizarChavePix("12.345.678/0001-95"), { tipo: "cnpj", chave: "12345678000195" });
  assert.deepEqual(normalizarChavePix("12.ABC.345/01DE-35"), { tipo: "cnpj", chave: "12ABC34501DE35" });
  assert.deepEqual(normalizarChavePix("529.982.247-25"), { tipo: "cpf", chave: "52998224725" });
  assert.deepEqual(normalizarChavePix("(27) 99999-0000"), { tipo: "telefone", chave: "+5527999990000" });
  assert.deepEqual(normalizarChavePix("+55 27 99999-0000"), { tipo: "telefone", chave: "+5527999990000" });
  assert.deepEqual(normalizarChavePix("123E4567-E12B-12D1-A456-426655440000"), { tipo: "aleatoria", chave: "123e4567-e12b-12d1-a456-426655440000" });
  assert.deepEqual(normalizarChavePix("Fulano@Exemplo.com"), { tipo: "email", chave: "Fulano@Exemplo.com" });
  assert.throws(() => normalizarChavePix("12345678000199"), /CNPJ da chave Pix não confere/);
  assert.throws(() => normalizarChavePix("+1 555 1234"), /use \+55/);
  assert.throws(() => normalizarChavePix("fulano@"), /incompleto/);
  assert.throws(() => normalizarChavePix(""), /Informe/);
  assert.throws(() => gerarPix({ chave: "123", nome: "x", cidade: "y" }), /não reconhecida/);
});

test("pix: o Portal (PHP) gera e lê igual à Central", () => {
  const casos = [
    { chave: "123e4567-e12b-12d1-a456-426655440000", nome: "Fulano de Tal", cidade: "BRASILIA" },
    { chave: "12.345.678/0001-95", nome: "Escritório Contábil Ação", cidade: "São Mateus", valorCentavos: 9990, txid: "GUIA-123", infoAdicional: "Honorários dez/2026" },
    { chave: "(27) 99999-0000", nome: "", cidade: "", valorCentavos: 1 },
  ];
  const chaves = ["12.ABC.345/01DE-35", "529.982.247-25", "+55 27 99999-0000", "fulano@", "12345678000199", "abc"];
  const codigos = [OFICIAL, BRCODE, OFICIAL.replace("Fulano", "Fulana"), "00020101021226PIXINTER", ""];
  const script = `require 'site/api/pix-br.php';
    $casos = json_decode($argv[1], true); $chaves = json_decode($argv[2], true); $codigos = json_decode($argv[3], true);
    $g = array_map(fn($c) => pix_gerar($c['chave'], $c['nome'], $c['cidade'], $c['valorCentavos'] ?? null, $c['txid'] ?? '', $c['infoAdicional'] ?? ''), $casos);
    $k = array_map(function ($c) { try { return pix_normalizar_chave($c); } catch (Exception $e) { return ['erro' => $e->getMessage()]; } }, $chaves);
    $l = array_map('pix_ler', $codigos);
    echo json_encode(['g' => $g, 'k' => $k, 'l' => $l], JSON_UNESCAPED_UNICODE);`;
  const php = JSON.parse(execFileSync("php", ["-r", script, "--", JSON.stringify(casos), JSON.stringify(chaves), JSON.stringify(codigos)], { encoding: "utf8" }));
  assert.deepEqual(php.g, casos.map((c) => gerarPix(c)));
  assert.deepEqual(php.k, chaves.map((c) => { try { return normalizarChavePix(c); } catch (e) { return { erro: (e as Error).message }; } }));
  assert.deepEqual(php.l, codigos.map((c) => lerPix(c)));
});
