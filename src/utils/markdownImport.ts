// File.text() always decodes as UTF-8. Windows editors can also save Markdown
// as UTF-16 with a BOM; decode those files before handing text to Muya.
export async function readMarkdownFile(file: Pick<Blob, 'arrayBuffer'>): Promise<string> {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe
        ? 'utf-16le'
        : bytes[0] === 0xfe && bytes[1] === 0xff
            ? 'utf-16be'
            : 'utf-8'

    // Fail before replacing the current document if the file cannot be decoded.
    return new TextDecoder(encoding, { fatal: true }).decode(bytes).replace(/^\uFEFF/, '')
}
