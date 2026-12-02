import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const OPEN_LINES = [
  'Tira que vou cagar',
  'Aí tá gostoso',
  'Para de me cutucar',
  'Sai pra lá, chefe',
  'Eita porra',
  'Me respeita, irmão',
  'Olha o dedo!',
  'Quase derrubei o CRM',
  'Isso aí é assédio kkkk',
  'Vou chamar o Matheus',
];

/** Se o mouse ficar em cima: só essa escada, sem repetir o cardápio inteiro */
const HOLD_LINES = [
  'Tira…',
  'Tira tira…',
  'Tira tira tira',
  'Tira tira tira por favor',
  'CHEFE TIRA KKKK',
];

const RAGE_LINES = [
  'TÁ ME TESTANDO?!',
  'VOU DESTRUIR SEU CRM OTÁRIO',
  'Apagando leads…',
  'Formatando o banco…',
  '3… 2… 1… BOOM',
];

const JOKE_LINE = 'Foi só brincadeira, lindão 😌';

const LEAVE_LINES = ['LÁ ELEEEE', 'LÁ ELE', 'FOI EMBORA', 'SUMIU KKKK', 'FLW CHEFE'];

type Mood = 'idle' | 'hover' | 'rage' | 'nuke' | 'boom' | 'joke';
type BubbleKind = 'hover' | 'leave' | 'rage' | 'joke' | null;

/* Logo / Bot interativo — olhos seguem o cursor + falas zoadas no hero */
export function ZapFlowLogo({
  size = 42,
  onClick,
  title = 'ZapFlow OS',
  className = '',
  hero = false,
}: {
  size?: number;
  onClick?: () => void;
  title?: string;
  className?: string;
  hero?: boolean;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [look, setLook] = useState({ x: 0, y: 0 });
  const [blink, setBlink] = useState(false);
  const [bubble, setBubble] = useState<string | null>(null);
  const [bubbleKind, setBubbleKind] = useState<BubbleKind>(null);
  const [mood, setMood] = useState<Mood>('idle');
  const moodRef = useRef<Mood>('idle');
  const leaveTimer = useRef<number | null>(null);
  const holdTimers = useRef<number[]>([]);
  const rageTimers = useRef<number[]>([]);
  const locked = useRef(false);

  const setMoodSafe = (next: Mood) => {
    moodRef.current = next;
    setMood(next);
  };

  const clearHold = () => {
    holdTimers.current.forEach((id) => window.clearTimeout(id));
    holdTimers.current = [];
  };

  const clearRage = () => {
    rageTimers.current.forEach((id) => window.clearTimeout(id));
    rageTimers.current = [];
  };

  const clearLeave = () => {
    if (leaveTimer.current) {
      window.clearTimeout(leaveTimer.current);
      leaveTimer.current = null;
    }
  };

  const setRedScreen = (on: boolean) => {
    document.documentElement.classList.toggle('zf-crm-rage', on);
  };

  const resetSoft = () => {
    locked.current = false;
    clearRage();
    setMoodSafe('idle');
    setBubble(null);
    setBubbleKind(null);
    setRedScreen(false);
  };

  const startMeltdown = () => {
    locked.current = true;
    clearHold();
    clearLeave();
    clearRage();
    setMoodSafe('rage');
    setBubbleKind('rage');
    setBubble(RAGE_LINES[0]);
    setRedScreen(true);

    const steps: Array<{ at: number; run: () => void }> = [
      {
        at: 900,
        run: () => {
          setBubble(RAGE_LINES[1]);
        },
      },
      {
        at: 2200,
        run: () => {
          setMoodSafe('nuke');
          setBubble(RAGE_LINES[2]);
        },
      },
      {
        at: 3400,
        run: () => setBubble(RAGE_LINES[3]),
      },
      {
        at: 4600,
        run: () => setBubble(RAGE_LINES[4]),
      },
      {
        at: 5600,
        run: () => {
          setMoodSafe('boom');
          setBubble(null);
          setBubbleKind(null);
        },
      },
      {
        at: 7200,
        run: () => {
          setMoodSafe('joke');
          setBubbleKind('joke');
          setBubble(JOKE_LINE);
          setRedScreen(false);
        },
      },
      {
        at: 9800,
        run: () => resetSoft(),
      },
    ];

    steps.forEach(({ at, run }) => {
      rageTimers.current.push(window.setTimeout(run, at));
    });
  };

  // Só no mount/unmount — NÃO depende de mood (senão mata os timers da pirraça)
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const el = ref.current;
      if (!el) return;
      const m = moodRef.current;
      if (locked.current && (m === 'boom' || m === 'joke')) return;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy) || 1;
      const max = m === 'rage' || m === 'nuke' ? 4.2 : 2.6;
      const factor = Math.min(1, dist / 240);
      setLook({ x: (dx / dist) * max * factor, y: (dy / dist) * max * factor });
    };
    window.addEventListener('mousemove', onMove, { passive: true });

    const iv = window.setInterval(() => {
      if (locked.current) return;
      setBlink(true);
      window.setTimeout(() => setBlink(false), 140);
    }, 4200);

    return () => {
      window.removeEventListener('mousemove', onMove);
      window.clearInterval(iv);
      clearLeave();
      clearHold();
      clearRage();
      setRedScreen(false);
    };
  }, []);

  const onEnter = () => {
    if (!hero) return;
    if (locked.current) return;
    clearLeave();
    clearHold();
    setMoodSafe('hover');
    const opener = OPEN_LINES[Math.floor(Math.random() * OPEN_LINES.length)];
    setBubbleKind('hover');
    setBubble(opener);

    HOLD_LINES.forEach((line, i) => {
      holdTimers.current.push(
        window.setTimeout(() => {
          if (locked.current) return;
          setBubbleKind('hover');
          setBubble(line);
        }, 1700 + i * 1400),
      );
    });

    // Se NÃO tirar depois da escada → pirraça vermelha
    const meltdownAt = 1700 + (HOLD_LINES.length - 1) * 1400 + 1600;
    holdTimers.current.push(
      window.setTimeout(() => {
        if (locked.current) return;
        startMeltdown();
      }, meltdownAt),
    );
  };

  const onLeave = () => {
    if (!hero) return;
    if (locked.current) return; // meltdown já começou — deixa rolar
    clearHold();
    const bye = LEAVE_LINES[Math.floor(Math.random() * LEAVE_LINES.length)];
    setMoodSafe('idle');
    setBubbleKind('leave');
    setBubble(bye);
    clearLeave();
    leaveTimer.current = window.setTimeout(() => {
      setBubble(null);
      setBubbleKind(null);
      leaveTimer.current = null;
    }, 980);
  };

  const gid = hero ? 'zf-hero' : 'zf';
  const angry = mood === 'rage' || mood === 'nuke';
  const boom = mood === 'boom';
  const joke = mood === 'joke';
  const staged = hero && (angry || boom || joke);
  const eyeFill = angry || boom ? '#ffe566' : '#d8f852';

  const logoInner = (
    <div
      ref={ref}
      className={[
        'zf-logo',
        hero ? 'zf-logo-hero' : '',
        angry ? 'zf-logo-rage' : '',
        boom ? 'zf-logo-boom' : '',
        joke ? 'zf-logo-joke' : '',
        staged ? 'zf-logo-staged' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      title={hero ? undefined : title}
      onClick={onClick}
      onKeyDown={(e) => e.key === 'Enter' && onClick?.()}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        cursor: onClick || hero ? 'pointer' : 'default',
        display: 'grid',
        placeItems: 'center',
        position: 'relative',
      }}
    >
      {hero && bubble && (
        <div
          className={`zf-bot-bubble ${bubbleKind ?? 'hover'}`}
          aria-live="polite"
          key={`${bubbleKind}-${bubble}`}
        >
          {bubble}
        </div>
      )}

      {hero && boom && (
        <div className="zf-bot-blast" aria-hidden="true">
          {Array.from({ length: 10 }).map((_, i) => (
            <span key={i} className={`zf-bot-shard s${i}`} />
          ))}
        </div>
      )}

      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
        className={boom ? 'zf-logo-svg-boom' : joke ? 'zf-logo-svg-back' : undefined}
      >
        <defs>
          <linearGradient id={`${gid}-body`} x1="4" y1="4" x2="44" y2="44" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={angry ? '#ef4444' : '#3b82f6'} />
            <stop offset="55%" stopColor={angry ? '#dc2626' : '#4f46e5'} />
            <stop offset="100%" stopColor={angry ? '#7f1d1d' : '#7c3aed'} />
          </linearGradient>
          <linearGradient id={`${gid}-visor`} x1="10" y1="14" x2="38" y2="34" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={angry ? '#2a0606' : '#12141c'} />
            <stop offset="100%" stopColor={angry ? '#450a0a' : '#1e2230'} />
          </linearGradient>
        </defs>
        <g className="zf-logo-antenna">
          <path d="M24 3v5" stroke={angry ? '#fecaca' : '#d8f852'} strokeWidth="3" strokeLinecap="round" />
          <circle cx="24" cy="3.5" r="2.5" fill={angry ? '#fecaca' : '#d8f852'} />
        </g>
        <rect className="zf-logo-body" x="4" y="8" width="40" height="36" rx="14" fill={`url(#${gid}-body)`} />
        <rect x="9" y="15" width="30" height="20" rx="9" fill={`url(#${gid}-visor)`} />
        <g className="zf-logo-eyes" transform={`translate(${look.x.toFixed(2)}, ${look.y.toFixed(2)})`}>
          {angry ? (
            <>
              <path d="M14 18.5 L20.5 20.5" stroke="#fecaca" strokeWidth="2.2" strokeLinecap="round" />
              <path d="M34 18.5 L27.5 20.5" stroke="#fecaca" strokeWidth="2.2" strokeLinecap="round" />
              <rect x="15" y="21.5" width="5.5" height="7.5" rx="2.75" fill={eyeFill} />
              <rect x="27.5" y="21.5" width="5.5" height="7.5" rx="2.75" fill={eyeFill} />
            </>
          ) : blink ? (
            <>
              <rect x="14.5" y="24" width="6.5" height="2" rx="1" fill={eyeFill} />
              <rect x="27" y="24" width="6.5" height="2" rx="1" fill={eyeFill} />
            </>
          ) : (
            <>
              <rect x="15" y="20.5" width="5.5" height="8.5" rx="2.75" fill={eyeFill} />
              <rect x="27.5" y="20.5" width="5.5" height="8.5" rx="2.75" fill={eyeFill} />
              <circle cx="16.8" cy="22.8" r="1.1" fill="#ffffff" />
              <circle cx="29.3" cy="22.8" r="1.1" fill="#ffffff" />
            </>
          )}
        </g>
      </svg>
    </div>
  );

  if (!hero) return logoInner;

  return (
    <>
      {staged ? <div style={{ width: size, height: size, marginBottom: 4 }} aria-hidden /> : logoInner}

      {staged &&
        createPortal(
          <>
            <div className={`zf-rage-veil ${boom ? 'boom' : mood === 'nuke' ? 'nuke' : ''}`} aria-hidden="true">
              <div className="zf-rage-scan" />
              {mood === 'nuke' && <div className="zf-rage-banner">DESTRUINDO CRM…</div>}
              {boom && <div className="zf-rage-banner boom">💥</div>}
            </div>
            <div className="zf-meltdown-stage">{logoInner}</div>
          </>,
          document.body,
        )}
    </>
  );
}
