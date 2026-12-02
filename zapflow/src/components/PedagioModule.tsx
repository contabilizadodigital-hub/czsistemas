import React, { useEffect, useState } from 'react';
import { Check, ExternalLink, Heart } from 'lucide-react';
import { ZapFlowLogo } from './ZapFlowLogo';

export interface ItemPedagio {
  id: string;
  tag: string;
  titulo: string;
  texto: string;
  acao: string;
  link: string;
}

const ITENS_PEDAGIO: ItemPedagio[] = [
  {
    id: 'grupo',
    tag: 'WA',
    titulo: 'Entrar no grupo do WhatsApp',
    texto: 'Onde a galera troca automação, tira dúvida do ZapFlow e recebe as novidades primeiro.',
    acao: 'Entrar',
    link: 'https://chat.whatsapp.com/Ls9XNiIPoM0LmLYgsHRfPV',
  },
  {
    id: 'achilles',
    tag: 'X',
    titulo: 'Seguir o @achillessjunior no X',
    texto: 'O amigo que bancou a reta final do ZapFlow. Sem ele o projeto não saía. Segue lá.',
    acao: 'Seguir',
    link: 'https://x.com/achillessjunior',
  },
  {
    id: 'x',
    tag: 'X',
    titulo: 'Seguir o @mongarde_ no X',
    texto: 'É onde saem os próximos repositórios abertos e as automações novas.',
    acao: 'Seguir',
    link: 'https://x.com/mongarde_',
  },
  {
    id: 'mvd',
    tag: 'BR',
    titulo: 'Pôr o seu projeto no ranking',
    texto: 'Cadastre o que você está construindo no mamaevireidev.com.br.',
    acao: 'Cadastrar',
    link: 'https://mamaevireidev.com.br',
  },
  {
    id: 'clara',
    tag: 'GH',
    titulo: 'Dar uma força ao Clara Finance',
    texto: 'Projeto de um amigo. Uma estrela no GitHub já ajuda muito.',
    acao: 'Ajudar',
    link: 'https://github.com/cesaroeduardo/clara-finance?utm_source=mamaevireidev&utm_medium=ranking&utm_campaign=clara-finance&mvd_cid=zVTQdltE9CLQS7Yf',
  },
  {
    id: 'deidegraca',
    tag: 'DG',
    titulo: 'Visitar o deidegraca.com.br',
    texto: 'Onde ficam todos os projetos que eu solto de graça. Dá uma passada lá.',
    acao: 'Visitar',
    link: 'https://deidegraca.com.br',
  },
  {
    id: 'joao',
    tag: 'X',
    titulo: 'Seguir o @joaoedicao no X',
    texto: 'Quem editou o vídeo de lançamento na faixa. Dá uma moral lá.',
    acao: 'Seguir',
    link: 'https://x.com/joaoedicao',
  },
];

const STORAGE_KEY = 'zapflow:pedagio';

export const PedagioModule: React.FC = () => {
  const [pagos, setPagos] = useState<string[]>([]);

  useEffect(() => {
    try {
      const salvo = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      if (Array.isArray(salvo)) setPagos(salvo);
    } catch {
      /* sem storage */
    }
  }, []);

  function marcarPago(id: string) {
    setPagos((atual) => {
      if (atual.includes(id)) return atual;
      const proximo = [...atual, id];
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(proximo));
        window.dispatchEvent(new Event(STORAGE_KEY));
      } catch {
        /* sem storage */
      }
      return proximo;
    });
  }

  const liberado = pagos.length >= ITENS_PEDAGIO.length;

  return (
    <div className="miolo">
      <section className="pedagio-stage">
        <div className="pedagio-dots" aria-hidden="true" />

        <div className="pedagio-inner">
          {/* Ilustração editorial da cancela + logo ZapFlow */}
          <div className="pedagio-hero-art">
            <div className="pedagio-avatar-wrap">
              <ZapFlowLogo size={54} />
            </div>
            <div className={`pedagio-gate-wrap ${liberado ? 'is-open' : ''}`}>
              <svg
                width="240"
                height="100"
                viewBox="0 0 280 120"
                fill="none"
                className="pedagio-gate-svg"
                aria-hidden="true"
              >
                <rect x="28" y="42" width="44" height="70" rx="10" fill="var(--superficie)" stroke="currentColor" strokeWidth="2.5" />
                <g className="pedagio-arm">
                  <rect x="64" y="56" width="186" height="16" rx="8" fill="var(--superficie)" stroke="currentColor" strokeWidth="2.5" />
                  <path
                    d="M92 56L104 72M126 56L138 72M160 56L172 72M194 56L206 72M228 56L240 72"
                    stroke="#ef4444"
                    strokeWidth="6"
                    strokeLinecap="round"
                  />
                </g>
                <circle cx="50" cy="64" r="9" fill="var(--rebaixo)" stroke="currentColor" strokeWidth="2.5" />
                <line x1="12" y1="112" x2="268" y2="112" stroke="var(--linha-forte)" strokeWidth="2" strokeDasharray="6 6" />
              </svg>
              <span className="pedagio-free-badge">{liberado ? 'Liberado' : '100% Grátis'}</span>
            </div>
          </div>

          <div className="pedagio-card">
            <span className="pedagio-kicker">Pedágio</span>
            <h1 className="pedagio-title">Aqui ninguém passa sem pagar o pedágio.</h1>
            <p className="pedagio-sub">
              O ZapFlow é aberto e grátis para sempre. O pedágio é outro: não custa nada e ajuda quem faz e quem está começando.
            </p>

            <a className="pedagio-dedica" href="https://x.com/achillessjunior" target="_blank" rel="noreferrer">
              <span className="pedagio-dedica-icon" aria-hidden="true">
                <Heart size={16} />
              </span>
              <span>
                <strong>Este projeto é dedicado ao Achilles.</strong>
                <small>Ele acreditou no ZapFlow e mandou o que faltava pra ele sair do papel. Obrigado, irmão. @achillessjunior</small>
              </span>
            </a>

            <div className="pedagio-checklist-head">
              <span>Checklist da cancela</span>
              <strong>{pagos.length}/{ITENS_PEDAGIO.length} pagos</strong>
            </div>

            <div className="pedagio-list">
              {ITENS_PEDAGIO.map((item) => {
                const pago = pagos.includes(item.id);
                return (
                  <div key={item.id} className="pedagio-row">
                    <div className="pedagio-row-left">
                      <span className={`pedagio-tag ${pago ? 'is-paid' : ''}`}>
                        {pago ? <Check size={15} /> : item.tag}
                      </span>
                      <div className="pedagio-row-copy">
                        <strong>{item.titulo}</strong>
                        <p>{item.texto}</p>
                      </div>
                    </div>

                    <a
                      href={item.link}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => marcarPago(item.id)}
                      className={`btn ${pago ? 'pedagio-btn-paid' : 'btn-acao'} pedagio-btn`}
                    >
                      <span>{pago ? 'Pago' : item.acao}</span>
                      <ExternalLink size={13} />
                    </a>
                  </div>
                );
              })}
            </div>

            <p className="pedagio-terms">
              Ao usar o ZapFlow você concorda com os{' '}
              <a href="/termos-de-uso.html" target="_blank" rel="noreferrer">Termos de Uso</a>.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
