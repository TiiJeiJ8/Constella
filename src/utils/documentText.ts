export function matchLeadingFrontMatter(text: string) {
    // Preserve the metadata as written; these fences identify a block rather
    // than implying that YAML/TOML/JSON should become a document heading.
    return /^(?:---\n[\s\S]+?\n---|\+\+\+\n[\s\S]+?\n\+\+\+|;;;\n[\s\S]+?\n;;;|\{\n[\s\S]+?\n\})(?:\n(?=\n|$)|$)/.exec(text)
}

export function stripMarkdownSyntax(text: string): string {
    return text
        .replace(/```[\s\S]*?```/g, 'code block')
        .replace(/`([^`\n]+)`/g, '$1')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\*([^*]+)\*/g, '$1')
        .replace(/~~([^~]+)~~/g, '$1')
        .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/^\s*[-*+]\s+/gm, '')
        .replace(/^\s*\d+\.\s+/gm, '')
        .replace(/^\s*>\s?/gm, '')
        .replace(/\$\$[\s\S]+?\$\$/g, 'formula')
        .replace(/\$([^$\n]+)\$/g, '$1')
        .replace(/\|/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
}

export function deriveDocumentTitle(text: string, fallback = 'document'): string {
    const normalized = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '')
    const frontMatter = matchLeadingFrontMatter(normalized)
    const lines = (frontMatter ? normalized.slice(frontMatter[0].length) : normalized)
        .split('\n')
        .map(line => stripMarkdownSyntax(line).trim())
        .filter(Boolean)

    return lines[0] || fallback
}

export function sanitizeFilename(name: string, fallback = 'document'): string {
    const normalized = name
        .replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

    return normalized || fallback
}

