import { BotaoConfirmar } from "@/components/acoes";
import { Ajuda } from "@/components/ui";
import { atualizacaoPreparada, historicoAtualizacoes, noPacote } from "@/lib/atualizacao";
import { pastaDados } from "@/lib/backup";
import { dataBR } from "@/lib/util";

/** Atualizar a Central (só no pacote para Windows). Envia o zip, confere, faz backup e deixa pronto para o próximo início. */
export function AtualizarCentral() {
  if (!noPacote()) return null;
  const { base } = pastaDados();
  const p = atualizacaoPreparada(base);
  const ult = historicoAtualizacoes(base).at(-1);
  return (
    <div style={{ marginTop: 16 }}>
      <h3 style={{ margin: "0 0 8px" }}>Atualizar a Central <Ajuda texto="Envie o Atualizacao-Central-do-Escritorio.zip. A Central confere que o pacote só traz programa (nunca dados), faz o backup criptografado e deixa a versão nova pronta. Ao abrir de novo, troca só os arquivos do programa, aplica as mudanças no banco e se confere. Se algo falhar, volta sozinha para a versão anterior, com o banco de antes." /></h3>
      {ult && (
        <p className={ult.ok ? "muted" : "aviso erro"} style={{ margin: "0 0 8px", fontSize: 13 }}>
          Última atualização: {ult.de} → {ult.para} em {dataBR(ult.em.slice(0, 10))}: {ult.ok ? "deu certo." : `não deu certo e voltou para a ${ult.de} (${ult.motivo}).`}
        </p>
      )}
      {p ? (
        <form action="/configuracoes/atualizacao" method="post" className="aviso linha" style={{ alignItems: "center", justifyContent: "space-between" }}>
          <input type="hidden" name="acao" value="cancelar" />
          <span><strong>Versão {p.para} pronta para instalar.</strong> Backup feito ({p.backup}). Feche a janela da Central e abra de novo para aplicar.</span>
          <BotaoConfirmar rotulo="Cancelar" classe="mini sec" titulo="Cancelar atualização" confirmar="Cancelar atualização" perigo={false}
            texto="Apaga a versão preparada. A Central continua como está." />
        </form>
      ) : (
        <form action="/configuracoes/atualizacao" method="post" encType="multipart/form-data" className="linha" style={{ alignItems: "center" }}>
          <input type="hidden" name="acao" value="preparar" />
          <input type="file" name="arquivo" accept=".zip,application/zip" required />
          <BotaoConfirmar rotulo="Atualizar" classe="" perigo={false} titulo="Atualizar a Central" confirmar="Conferir e preparar"
            texto={<>
              <p style={{ marginTop: 0 }}>A Central vai:</p>
              <ol style={{ paddingLeft: 20, margin: 0 }}>
                <li>conferir o pacote (só programa, nunca dados);</li>
                <li>fazer o backup criptografado agora;</li>
                <li>deixar a versão nova pronta.</li>
              </ol>
              <p style={{ marginBottom: 0 }}>Nada muda até você fechar e abrir a Central. Se a versão nova falhar ao abrir, volta a anterior com o banco de antes.</p>
            </>} />
        </form>
      )}
    </div>
  );
}
