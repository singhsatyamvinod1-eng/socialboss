// Deterministic ISO BMFF metadata fixture, not a playable media asset. Tests
// exercise our structural preflight; actual decoding remains the platform's job.
export function mp4Fixture({ seconds = 10, width = 1080, height = 1920, codec = 'avc1', rotate = false, audio = false, audioObjectType = 2 } = {}) {
  const box = (type, ...parts) => {
    const payload = Buffer.concat(parts), header = Buffer.alloc(8);
    header.writeUInt32BE(payload.length + 8); header.write(type, 4, 4, 'ascii');
    return Buffer.concat([header, payload]);
  };
  const track = (kind, sample) => {
    const mdhd = Buffer.alloc(24); mdhd.writeUInt32BE(1000, 12); mdhd.writeUInt32BE(seconds * 1000, 16);
    const hdlr = Buffer.alloc(12); hdlr.write(kind, 8);
    const stsd = Buffer.alloc(8); stsd.writeUInt32BE(1, 4);
    const tkhd = Buffer.alloc(84);
    tkhd.writeInt32BE(rotate && kind === 'vide' ? 0 : 65536, 40);
    tkhd.writeInt32BE(rotate && kind === 'vide' ? 65536 : 0, 44);
    tkhd.writeInt32BE(rotate && kind === 'vide' ? -65536 : 0, 52);
    tkhd.writeInt32BE(rotate && kind === 'vide' ? 0 : 65536, 56);
    return box('trak', box('tkhd', tkhd), box('mdia', box('mdhd', mdhd), box('hdlr', hdlr),
      box('minf', box('stbl', box('stsd', stsd, sample)))));
  };
  const visual = Buffer.alloc(78); visual.writeUInt16BE(width, 24); visual.writeUInt16BE(height, 26);
  const avc = Buffer.from([1, 66, 0, 30, 255, 225, 0, 2, 103, 0, 1, 0, 2, 104, 0]);
  const video = track('vide', box(codec, visual, box('avcC', avc)));
  const tracks = [video];
  if (audio) {
    const desc = (tag, ...parts) => { const data = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag, data.length]), data]); };
    const audioHeader = Buffer.alloc(28); audioHeader.writeUInt16BE(2, 16); audioHeader.writeUInt32BE(44100 * 65536, 24);
    const decoder = Buffer.alloc(13); decoder[0] = 0x40;
    const esds = box('esds', Buffer.alloc(4), desc(3, Buffer.alloc(3), desc(4, decoder, desc(5, Buffer.from([audioObjectType << 3 | 2, 16])))));
    tracks.push(track('soun', box('mp4a', audioHeader, esds)));
  }
  return Buffer.concat([box('ftyp', Buffer.from('isom0000isommp41')), box('moov', ...tracks), box('mdat', Buffer.from([0, 0, 0, 1, 0x65]))]);
}
