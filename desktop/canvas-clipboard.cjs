const PNG_MIME_TYPE = 'image/png';
const PNG_DATA_URL_PREFIX = `data:${PNG_MIME_TYPE};base64,`;
const PNG_HEADER = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const MAX_PNG_BYTES = 64 * 1024 * 1024;
const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_PNG_BYTES / 3);
const MAX_CANVAS_PIXELS = 32 * 1024 * 1024;

function decodeCanvasPNG(dataURL) {
  if (typeof dataURL !== 'string' || !dataURL.startsWith(PNG_DATA_URL_PREFIX)) {
    throw new Error('Expected a PNG canvas image.');
  }

  const encoded = dataURL.slice(PNG_DATA_URL_PREFIX.length);
  if (encoded.length > MAX_BASE64_LENGTH) throw new Error('The canvas image is too large to copy.');
  if (encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error('The canvas image contains invalid PNG data.');
  }

  const png = Buffer.from(encoded, 'base64');
  if (png.length < 33 || !png.subarray(0, PNG_HEADER.length).equals(PNG_HEADER)) {
    throw new Error('The canvas image contains invalid PNG data.');
  }
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (!width || !height) throw new Error('The canvas image is empty.');
  if (png.length > MAX_PNG_BYTES || width * height > MAX_CANVAS_PIXELS) {
    throw new Error('The canvas image is too large to copy.');
  }
  return png;
}

function writeCanvasToClipboard(dataURL, {nativeImage, clipboard, ClipboardItem}) {
  const png = decodeCanvasPNG(dataURL);
  const image = nativeImage.createFromBuffer(png);
  if (image.isEmpty()) throw new Error('The canvas image could not be decoded.');
  const blob = new Blob([png], {type: PNG_MIME_TYPE});
  return clipboard.write([new ClipboardItem({[PNG_MIME_TYPE]: blob})]);
}

module.exports = {writeCanvasToClipboard};
