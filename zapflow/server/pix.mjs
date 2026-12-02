import QRCode from 'qrcode';

// Gerador real de Pix BR Code padrão BACEN (EMVCo + CRC16-CCITT 0x1021)
function tlv(id, value) {
  const str = String(value);
  const len = String(str.length).padStart(2, '0');
  return `${id}${len}${str}`;
}

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 .\-@/]/g, '')
    .trim();
}

function crc16ccitt(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) crc = ((crc << 1) ^ 0x1021) & 0xffff;
      else crc = (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export async function generatePixCharge({ key, merchantName, city, amount, txid = 'ZAPFLOW', description = '' }) {
  const cleanKey = String(key || '').trim();
  if (!cleanKey) {
    return { ok: false, error: 'Configure sua chave Pix em Conexões antes de gerar cobranças.' };
  }

  const name = stripAccents(merchantName || 'ZAPFLOW').slice(0, 25) || 'ZAPFLOW';
  const cityClean = stripAccents(city || 'SAO PAULO').slice(0, 15) || 'SAO PAULO';
  const cleanTxid = stripAccents(txid || 'ZAPFLOW').replace(/[^a-zA-Z0-9]/g, '').slice(0, 25) || 'ZAPFLOW';
  const desc = stripAccents(description).slice(0, 40);

  let merchantAccount = tlv('00', 'br.gov.bcb.pix') + tlv('01', cleanKey);
  if (desc) merchantAccount += tlv('02', desc);

  let payload =
    tlv('00', '01') +
    tlv('26', merchantAccount) +
    tlv('52', '0000') +
    tlv('53', '986');

  const numAmount = Number(amount);
  if (numAmount > 0) {
    payload += tlv('54', numAmount.toFixed(2));
  }

  payload +=
    tlv('58', 'BR') +
    tlv('59', name) +
    tlv('60', cityClean) +
    tlv('62', tlv('05', cleanTxid)) +
    '6304';

  const brCode = payload + crc16ccitt(payload);
  const qrDataUrl = await QRCode.toDataURL(brCode, { width: 240, margin: 1 });

  return {
    ok: true,
    brCode,
    qrDataUrl,
    amount: numAmount > 0 ? numAmount : 0,
    key: cleanKey,
    merchantName: name,
    city: cityClean,
    description: description || 'Cobrança Pix',
  };
}
