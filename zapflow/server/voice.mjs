import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { getSetting, uid } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const AUDIO_DIR = path.resolve(process.env.ZAPFLOW_DATA_DIR || path.resolve(__dirname, '..', 'data'), 'audio');
fs.mkdirSync(AUDIO_DIR, { recursive: true });

export const BUILTIN_VOICES = [
  { id: 'pt-BR-ThalitaMultilingualNeural', name: 'Thalita HD (Feminina · Natural PT-BR)' },
  { id: 'en-US-AvaMultilingualNeural', name: 'Ava Multilingual HD (Feminina · Ultra Humana)' },
  { id: 'en-US-AndrewMultilingualNeural', name: 'Andrew Multilingual HD (Masculina · Fluida)' },
  { id: 'en-US-BrianMultilingualNeural', name: 'Brian Multilingual HD (Masculina · Consultiva)' },
  { id: 'en-US-EmmaMultilingualNeural', name: 'Emma Multilingual HD (Feminina · Suave)' },
  { id: 'pt-BR-AntonioNeural', name: 'Antônio (Masculina · Grave PT-BR)' },
];

export function getVoiceConfig() {
  const cfg = getSetting('voice_config', {
    engine: 'builtin', // 'builtin' | 'elevenlabs' | 'openai' | 'voicestudio'
    defaultVoice: 'pt-BR-ThalitaMultilingualNeural',
    elevenLabsKey: '',
    elevenLabsVoiceId: '',
    voiceStudioUrl: 'http://127.0.0.1:3900',
    autoVoiceReply: false,
  });
  // Atualiza automaticamente quem estava preso na voz antiga Francisca
  if (!cfg.defaultVoice || cfg.defaultVoice === 'pt-BR-FranciscaNeural') {
    cfg.defaultVoice = 'pt-BR-ThalitaMultilingualNeural';
  }
  return cfg;
}

export async function getVoiceStudioStatus() {
  const cfg = getVoiceConfig();
  const engine = cfg.engine || 'builtin';
  if (engine === 'builtin') {
    return {
      online: true,
      engine: 'builtin',
      voices: BUILTIN_VOICES,
      detail: 'Voz neural PT-BR embutida ativa (zero dependências, grátis)',
    };
  }
  if (engine === 'elevenlabs') {
    return {
      online: Boolean(cfg.elevenLabsKey),
      engine: 'elevenlabs',
      voices: BUILTIN_VOICES,
      detail: cfg.elevenLabsKey ? 'ElevenLabs BYOK configurada (voz clonada)' : 'Cole sua chave ElevenLabs em Conexões',
    };
  }
  if (engine === 'openai') {
    const aiCfg = getSetting('ai_config', {});
    return {
      online: Boolean(aiCfg.apiKey && aiCfg.provider === 'openai'),
      engine: 'openai',
      voices: [
        { id: 'nova', name: 'Nova (OpenAI)' },
        { id: 'onyx', name: 'Onyx (OpenAI)' },
        { id: 'alloy', name: 'Alloy (OpenAI)' },
        { id: 'shimmer', name: 'Shimmer (OpenAI)' },
      ],
      detail: aiCfg.apiKey ? 'OpenAI TTS ativo via chave BYOK' : 'Configure sua chave OpenAI em Conexões',
    };
  }
  // Optional: local VoiceStudio
  const base = (cfg.voiceStudioUrl || 'http://127.0.0.1:3900').replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}/.well-known/voicestudio-speech`, { signal: AbortSignal.timeout(1800) });
    if (res.ok) {
      return { online: true, engine: 'voicestudio', voices: BUILTIN_VOICES, detail: `VoiceStudio local conectado em ${base}` };
    }
  } catch {}
  return {
    online: false,
    engine: 'voicestudio',
    voices: BUILTIN_VOICES,
    detail: `VoiceStudio local não detectado em ${base} (opcional — você pode usar o motor embutido gratuito).`,
  };
}

const ALLOWED_BUILTIN = new Set(BUILTIN_VOICES.map((v) => v.id));

async function synthesizeBuiltin(text, voiceId) {
  const voice = voiceId && ALLOWED_BUILTIN.has(voiceId) ? voiceId : 'pt-BR-ThalitaMultilingualNeural';
  const tts = new MsEdgeTTS();
  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
  const { audioStream } = tts.toStream(text);
  const chunks = [];
  await new Promise((resolve, reject) => {
    audioStream.on('data', (c) => chunks.push(c));
    audioStream.on('end', resolve);
    audioStream.on('error', reject);
  });
  const buf = Buffer.concat(chunks);
  if (buf.length < 100) throw new Error('Áudio gerado vazio.');
  const file = `${uid('aud')}.mp3`;
  const full = path.join(AUDIO_DIR, file);
  fs.writeFileSync(full, buf);
  return { ok: true, provider: 'neural-hd', audioUrl: `/api/audio/${file}`, filePath: full, voice };
}

export async function synthesizeSpeech({ text, voiceId }) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return { ok: false, error: 'Texto vazio para gerar áudio.' };

  const vCfg = getVoiceConfig();
  const aiCfg = getSetting('ai_config', {});
  const engine = vCfg.engine || 'builtin';
  const chosenVoice = voiceId || vCfg.defaultVoice || 'pt-BR-ThalitaMultilingualNeural';

  // 1. ElevenLabs BYOK (Flash v2.5 — ultra baixa latência + voz clonada PT-BR)
  if (engine === 'elevenlabs' && vCfg.elevenLabsKey && (vCfg.elevenLabsVoiceId || voiceId)) {
    const vid = voiceId || vCfg.elevenLabsVoiceId;
    try {
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(vid)}`, {
        method: 'POST',
        headers: {
          'xi-api-key': vCfg.elevenLabsKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: cleanText, model_id: 'eleven_flash_v2_5' }),
        signal: AbortSignal.timeout(25000),
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        const file = `${uid('aud')}.mp3`;
        const full = path.join(AUDIO_DIR, file);
        fs.writeFileSync(full, buf);
        return { ok: true, provider: 'elevenlabs', audioUrl: `/api/audio/${file}`, filePath: full, voice: vid };
      }
    } catch {}
  }

  // 2. VoiceStudio Local (100% opcional)
  if (engine === 'voicestudio') {
    const base = (vCfg.voiceStudioUrl || 'http://127.0.0.1:3900').replace(/\/+$/, '');
    try {
      const res = await fetch(`${base}/v1/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'tts-1', input: cleanText, voice: chosenVoice, response_format: 'mp3' }),
        signal: AbortSignal.timeout(25000),
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        const file = `${uid('aud')}.mp3`;
        const full = path.join(AUDIO_DIR, file);
        fs.writeFileSync(full, buf);
        return { ok: true, provider: 'voicestudio', audioUrl: `/api/audio/${file}`, filePath: full, voice: chosenVoice };
      }
    } catch {}
  }

  // 3. OpenAI TTS BYOK
  if (engine === 'openai' && aiCfg.provider === 'openai' && aiCfg.apiKey) {
    try {
      const res = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aiCfg.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gpt-4o-mini-tts',
          input: cleanText,
          voice: ['alloy', 'ash', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer'].includes(chosenVoice) ? chosenVoice : 'coral',
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        const file = `${uid('aud')}.mp3`;
        const full = path.join(AUDIO_DIR, file);
        fs.writeFileSync(full, buf);
        return { ok: true, provider: 'openai-tts', audioUrl: `/api/audio/${file}`, filePath: full, voice: chosenVoice };
      }
    } catch {}
  }

  // 4. Padrão de fábrica (e fallback): Voz Neural PT-BR embutida (grátis, zero dependências externas!)
  try {
    return await synthesizeBuiltin(cleanText, chosenVoice);
  } catch (err) {
    return { ok: false, error: `Falha ao gerar áudio: ${err.message}` };
  }
}
