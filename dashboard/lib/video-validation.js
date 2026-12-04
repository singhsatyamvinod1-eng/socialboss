import { AppError } from './platforms.js';

// Read bounded ISO BMFF metadata locally. This is a preflight, not a video
// decoder: platforms still perform their own media processing after upload.
function boxes(bytes, start = 0, end = bytes.length) {
  const result = [];
  for (let cursor = start; cursor < end;) {
    if (result.length >= 10000 || end - cursor < 8) throw new Error('The MP4 has incomplete box data.');
    let size = bytes.readUInt32BE(cursor), header = 8;
    const type = bytes.toString('ascii', cursor + 4, cursor + 8);
    if (size === 1) {
      if (end - cursor < 16) throw new Error('The MP4 is truncated.');
      const large = bytes.readBigUInt64BE(cursor + 8);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('The MP4 box size is invalid.');
      size = Number(large); header = 16;
    } else if (size === 0) size = end - cursor;
    if (size < header || cursor + size > end) throw new Error('The MP4 is truncated or has an invalid box size.');
    result.push({ type, start: cursor, data: cursor + header, end: cursor + size });
    cursor += size;
  }
  return result;
}

function requireBox(items, type) {
  const box = items.find(item => item.type === type);
  if (!box) throw new Error(`The MP4 is missing its ${type} metadata.`);
  return box;
}

function requireLength(box, size) {
  if (box.end - box.data < size) throw new Error('The MP4 contains truncated track metadata.');
}

function duration(bytes, box) {
  requireLength(box, 24);
  const version = bytes[box.data];
  if (version !== 0 && version !== 1) throw new Error('The MP4 timing version is unsupported.');
  if (version === 1) requireLength(box, 36);
  const scale = bytes.readUInt32BE(box.data + (version === 1 ? 20 : 12));
  const ticks = version === 1 ? Number(bytes.readBigUInt64BE(box.data + 24)) : bytes.readUInt32BE(box.data + 16);
  if (!scale || !Number.isSafeInteger(ticks) || !ticks) throw new Error('The MP4 duration could not be read.');
  return ticks / scale;
}

function descriptor(bytes, start, end, wanted) {
  for (let cursor = start; cursor < end;) {
    const tag = bytes[cursor++];
    let size = 0, complete = false;
    for (let count = 0; count < 4 && cursor < end; count++) {
      const byte = bytes[cursor++]; size = size * 128 + (byte & 127);
      if (!(byte & 128)) { complete = true; break; }
    }
    if (!complete || cursor + size > end) throw new Error('The MP4 audio configuration is incomplete.');
    if (tag === wanted) return { data: cursor, end: cursor + size };
    cursor += size;
  }
  throw new Error('The AAC audio configuration could not be read.');
}

function audioFormat(bytes, entry) {
  if (entry.type !== 'mp4a') return { codec: entry.type, objectType: null };
  requireLength(entry, 28);
  if (bytes.readUInt16BE(entry.data + 8) !== 0) throw new Error('Export audio using the standard AAC MP4 format.');
  const config = requireBox(boxes(bytes, entry.data + 28, entry.end), 'esds'); requireLength(config, 4);
  const es = descriptor(bytes, config.data + 4, config.end, 3); requireLength(es, 3);
  const flags = bytes[es.data + 2]; let start = es.data + 3;
  if (flags & 128) start += 2;
  if (flags & 64) { if (start >= es.end) throw new Error('The MP4 audio configuration is incomplete.'); start += 1 + bytes[start]; }
  if (flags & 32) start += 2;
  const decoder = descriptor(bytes, start, es.end, 4); requireLength(decoder, 13);
  const codec = bytes[decoder.data];
  const specific = descriptor(bytes, decoder.data + 13, decoder.end, 5); requireLength(specific, 2);
  return { codec: entry.type, objectType: codec === 0x40 ? bytes[specific.data] >> 3 : null,
    channels: bytes.readUInt16BE(entry.data + 16), sampleRate: bytes.readUInt32BE(entry.data + 24) >>> 16 };
}

function checkAvcConfig(bytes, box) {
  requireLength(box, 7);
  if (bytes[box.data] !== 1) throw new Error('The H.264 configuration is unreadable.');
  let cursor = box.data + 6;
  const sequenceCount = bytes[box.data + 5] & 31;
  if (!sequenceCount) throw new Error('The H.264 configuration has no sequence parameters.');
  const skipArrays = count => {
    for (let index = 0; index < count; index++) {
      if (cursor + 2 > box.end) throw new Error('The H.264 configuration is truncated.');
      const size = bytes.readUInt16BE(cursor); cursor += 2;
      if (!size || cursor + size > box.end) throw new Error('The H.264 configuration is truncated.');
      cursor += size;
    }
  };
  skipArrays(sequenceCount);
  if (cursor >= box.end || !bytes[cursor]) throw new Error('The H.264 configuration has no picture parameters.');
  skipArrays(bytes[cursor++]);
}

export function readVideoMetadata(bytes) {
  try {
    const top = boxes(bytes);
    requireBox(top, 'ftyp');
    const movie = requireBox(top, 'moov');
    if (!top.some(box => box.type === 'mdat' && box.end > box.data)) throw new Error('The MP4 has no video data.');
    if (top.some(box => box.type === 'moof')) throw new Error('Fragmented MP4 files must be exported as a regular MP4 first.');
    const tracks = boxes(bytes, movie.data, movie.end).filter(box => box.type === 'trak');
    if (!tracks.length || tracks.length > 32) throw new Error('The MP4 tracks could not be read.');
    const videos = [], audioCodecs = [], audioFormats = [];
    for (const track of tracks) {
      const trackBoxes = boxes(bytes, track.data, track.end);
      const media = requireBox(trackBoxes, 'mdia');
      const mediaBoxes = boxes(bytes, media.data, media.end);
      const handler = requireBox(mediaBoxes, 'hdlr'); requireLength(handler, 12);
      const kind = bytes.toString('ascii', handler.data + 8, handler.data + 12);
      if (!['vide', 'soun'].includes(kind)) continue;
      const info = requireBox(mediaBoxes, 'minf');
      const table = requireBox(boxes(bytes, info.data, info.end), 'stbl');
      const description = requireBox(boxes(bytes, table.data, table.end), 'stsd'); requireLength(description, 8);
      const entries = boxes(bytes, description.data + 8, description.end);
      if (entries.length !== 1 || bytes.readUInt32BE(description.data + 4) !== 1) throw new Error('Export the MP4 with one codec per track.');
      const entry = entries[0];
      if (kind === 'soun') { audioCodecs.push(entry.type); audioFormats.push(audioFormat(bytes, entry)); continue; }
      requireLength(entry, 78);
      let width = bytes.readUInt16BE(entry.data + 24), height = bytes.readUInt16BE(entry.data + 26);
      if (!width || !height || width > 16384 || height > 16384) throw new Error('The MP4 picture dimensions could not be read.');
      const header = trackBoxes.find(box => box.type === 'tkhd');
      if (header) {
        const matrix = header.data + (bytes[header.data] === 1 ? 52 : 40);
        if (matrix + 20 <= header.end) {
          const a = bytes.readInt32BE(matrix), b = bytes.readInt32BE(matrix + 4);
          const c = bytes.readInt32BE(matrix + 12), d = bytes.readInt32BE(matrix + 16);
          if (a === 0 && d === 0 && Math.abs(b) === 65536 && Math.abs(c) === 65536) [width, height] = [height, width];
        }
      }
      const codecConfig = boxes(bytes, entry.data + 78, entry.end);
      if (['avc1', 'avc3'].includes(entry.type)) {
        checkAvcConfig(bytes, requireBox(codecConfig, 'avcC'));
      }
      videos.push({ width, height, durationSeconds: duration(bytes, requireBox(mediaBoxes, 'mdhd')), videoCodec: entry.type });
    }
    if (videos.length !== 1) throw new Error('Export the MP4 with one video track.');
    return { valid: true, ...videos[0], audioCodecs, audioFormats, checkedAt: new Date().toISOString() };
  } catch (error) {
    return { valid: false, error: error instanceof RangeError ? 'The MP4 contains truncated metadata.' : error.message };
  }
}

// Compatibility bounds are intentionally narrower than some subscription-only
// formats. Sources checked 2026-12-04:
// https://www.linkedin.com/help/linkedin/answer/a548372
// https://help.x.com/en/using-x/x-videos
// https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media
export function validateVideoPublishing(metadata, platforms, placement) {
  if (!metadata?.valid) throw new AppError(`This video cannot be scheduled yet. ${metadata?.error || 'Its metadata could not be read.'} Export a complete H.264 MP4 and try again, or keep it as a draft.`);
  if (!['avc1', 'avc3'].includes(metadata.videoCodec) || metadata.audioFormats.some(audio => audio.codec !== 'mp4a' || ![2, 5, 29].includes(audio.objectType) || !audio.channels || !audio.sampleRate)) {
    throw new AppError('Socialboss video publishing supports H.264 video with AAC audio, or no audio. Export those settings or save a draft.');
  }
  const { durationSeconds: seconds, width, height } = metadata;
  if (!Number.isFinite(seconds) || seconds <= 0) throw new AppError('The video duration could not be read. Export a complete MP4 first.');
  if (placement === 'story' && (seconds < 3 || seconds > 60)) {
    throw new AppError('Socialboss Meta stories support videos from 3 to 60 seconds. Trim or split this video before scheduling.');
  }
  for (const platform of platforms) {
    if (platform === 'x' && seconds > 140) throw new AppError('Socialboss uses the standard X video limit of 140 seconds. Trim the video or publish a longer video directly with an eligible X subscription.');
    if (platform === 'linkedin') {
      if (seconds < 3 || seconds > 900) throw new AppError('LinkedIn desktop videos must be from 3 seconds to 15 minutes.');
      if (width < 256 || height < 144 || width > 4096 || height > 2304 || width / height < 1 / 2.4 || width / height > 2.4) {
        throw new AppError('Use a LinkedIn video between 256 × 144 and 4096 × 2304 pixels, with an aspect ratio between 1:2.4 and 2.4:1.');
      }
    }
    if (platform === 'instagram') {
      if (metadata.audioFormats.some(audio => audio.channels < 1 || audio.channels > 2 || audio.sampleRate > 48000)) throw new AppError('For Instagram, use mono or stereo AAC audio at 48 kHz or below.');
      if (seconds < 3 || seconds > 900) throw new AppError('Instagram videos must be from 3 seconds to 15 minutes for Socialboss publishing.');
      if (width > 1920 || width / height < (placement === 'story' ? 0.1 : 0.01) || width / height > 10) {
        throw new AppError('For Instagram, export a video up to 1920 pixels wide with a supported aspect ratio. A 1080 × 1920 portrait video is recommended.');
      }
    }
  }
}
