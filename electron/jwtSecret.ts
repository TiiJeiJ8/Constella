import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { SafeStorage } from 'electron'

type SecretFile = { version: 1; provider: 'electron-safeStorage'; ciphertext: string }
type Options = { storagePath: string; legacyConfigPath: string; safeStorage: SafeStorage }

const minimumSecretLength = 32
const placeholderSecrets = new Set(['your_jwt_secret_key', 'your_jwt_secret_key_change_in_production', 'changeme', 'change_me', 'default'])

function validSecret(value: string | undefined): value is string {
    const secret = value?.trim()
    return Boolean(secret && secret.length >= minimumSecretLength && !placeholderSecrets.has(secret))
}

function storedFile(value: unknown): SecretFile {
    if (!value || typeof value !== 'object') throw Object.assign(new Error('Stored key is invalid'), { code: 'JWT_KEY_INVALID' })
    const record = value as Record<string, unknown>
    if (record.version !== 1 || record.provider !== 'electron-safeStorage' || typeof record.ciphertext !== 'string' || !record.ciphertext) {
        throw Object.assign(new Error('Stored key is invalid'), { code: 'JWT_KEY_INVALID' })
    }
    return record as SecretFile
}

function legacySecret(filePath: string): string | undefined {
    if (!fs.existsSync(filePath)) return undefined
    const content = fs.readFileSync(filePath, 'utf8')
    const section = content.match(/^jwt:\s*\r?\n((?:^[ \t]+.*\r?\n?)*)/m)?.[1]
    const value = section?.match(/^[ \t]+secret:\s*(?:['"]([^'"]*)['"]|([^#\r\n]*?))\s*(?:#.*)?$/m)
    return value ? (value[1] ?? value[2]).trim() : undefined
}

function clearLegacySecret(filePath: string): void {
    if (!fs.existsSync(filePath)) return
    const content = fs.readFileSync(filePath, 'utf8')
    const section = content.match(/^jwt:\s*\r?\n((?:^[ \t]+.*\r?\n?)*)/m)
    if (!section || !/^[ \t]+secret:/m.test(section[1])) return
    const cleaned = section[1].replace(/^[ \t]+secret:.*(?:\r?\n|$)/m, '')
    const replacement = cleaned.trim() ? 'jwt:\n' + cleaned : ''
    const next = content.replace(section[0], replacement)
    const temporaryPath = filePath + '.' + process.pid + '.tmp'
    try {
        const descriptor = fs.openSync(temporaryPath, 'wx', 0o600)
        try {
            fs.writeFileSync(descriptor, next, 'utf8')
            fs.fsyncSync(descriptor)
        } finally {
            fs.closeSync(descriptor)
        }
        fs.rmSync(filePath, { force: true })
        fs.renameSync(temporaryPath, filePath)
    } finally {
        if (fs.existsSync(temporaryPath)) fs.rmSync(temporaryPath, { force: true })
    }
}

export function createJwtSecretManager(options: Options) {
    let operation: Promise<string> | undefined

    async function withLock<T>(callback: () => Promise<T>): Promise<T> {
        const lockPath = options.storagePath + '.lock'
        fs.mkdirSync(path.dirname(options.storagePath), { recursive: true })
        const deadline = Date.now() + 15000
        while (true) {
            try {
                fs.mkdirSync(lockPath)
                break
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
                try {
                    if (Date.now() - fs.statSync(lockPath).mtimeMs > 60000) fs.rmSync(lockPath, { recursive: true, force: true })
                } catch (statError) {
                    if ((statError as NodeJS.ErrnoException).code !== 'ENOENT') throw statError
                }
                if (Date.now() >= deadline) throw Object.assign(new Error('JWT key storage is busy'), { code: 'JWT_KEY_STORAGE_BUSY' })
                await new Promise(resolve => setTimeout(resolve, 100))
            }
        }
        try {
            return await callback()
        } finally {
            fs.rmSync(lockPath, { recursive: true, force: true })
        }
    }

    async function persist(secret: string): Promise<void> {
        const encrypted = await options.safeStorage.encryptStringAsync(secret)
        const ciphertext = encrypted.toString('base64')
        const temporaryPath = options.storagePath + '.' + process.pid + '.tmp'
        const saved: SecretFile = { version: 1, provider: 'electron-safeStorage', ciphertext }
        fs.mkdirSync(path.dirname(options.storagePath), { recursive: true })
        try {
            const descriptor = fs.openSync(temporaryPath, 'wx', 0o600)
            try {
                fs.writeFileSync(descriptor, JSON.stringify(saved) + '\n')
                fs.fsyncSync(descriptor)
            } finally {
                fs.closeSync(descriptor)
            }
            const checked = await options.safeStorage.decryptStringAsync(Buffer.from(ciphertext, 'base64'))
            if (checked.result !== secret) throw Object.assign(new Error('Encrypted key verification failed'), { code: 'JWT_KEY_WRITE_FAILED' })
            const backupPath = options.storagePath + '.bak'
            fs.rmSync(backupPath, { force: true })
            if (fs.existsSync(options.storagePath)) fs.renameSync(options.storagePath, backupPath)
            try {
                fs.renameSync(temporaryPath, options.storagePath)
                fs.rmSync(backupPath, { force: true })
            } catch (error) {
                if (!fs.existsSync(options.storagePath) && fs.existsSync(backupPath)) fs.renameSync(backupPath, options.storagePath)
                throw error
            }
        } finally {
            if (fs.existsSync(temporaryPath)) fs.rmSync(temporaryPath, { force: true })
        }
    }

    async function load(): Promise<string> {
        const storageBackend = options.safeStorage.getSelectedStorageBackend?.()
        if (!await options.safeStorage.isAsyncEncryptionAvailable() || storageBackend === 'basic_text') {
            throw Object.assign(new Error('System credential encryption is unavailable'), { code: 'JWT_KEY_ENCRYPTION_UNAVAILABLE' })
        }
        const external = process.env.JWT_SECRET
        if (external !== undefined && !validSecret(external)) {
            throw Object.assign(new Error('JWT_SECRET is invalid'), { code: 'JWT_SECRET_INVALID' })
        }
        const externalSecret = external?.trim()
        if (externalSecret) {
            const legacy = legacySecret(options.legacyConfigPath)
            if (!fs.existsSync(options.storagePath) && legacy !== undefined) {
                if (!validSecret(legacy)) throw Object.assign(new Error('Legacy JWT secret is invalid'), { code: 'JWT_KEY_INVALID' })
                await persist(legacy.trim())
            }
            if (legacy !== undefined) clearLegacySecret(options.legacyConfigPath)
            return externalSecret
        }
        let secret: string | undefined
        if (fs.existsSync(options.storagePath)) {
            try {
                const saved = storedFile(JSON.parse(fs.readFileSync(options.storagePath, 'utf8')))
                const result = await options.safeStorage.decryptStringAsync(Buffer.from(saved.ciphertext, 'base64'))
                if (!validSecret(result.result)) throw Object.assign(new Error('Decrypted key is invalid'), { code: 'JWT_KEY_DECRYPT_FAILED' })
                if (result.shouldReEncrypt) await persist(result.result)
                secret = result.result
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code) throw error
                throw Object.assign(new Error('Stored key cannot be decrypted', { cause: error }), { code: 'JWT_KEY_DECRYPT_FAILED' })
            }
        }
        const legacy = legacySecret(options.legacyConfigPath)
        if (!secret) {
            secret = legacy === undefined ? randomBytes(48).toString('hex') : legacy.trim()
            if (!validSecret(secret)) throw Object.assign(new Error('Legacy JWT secret is invalid'), { code: 'JWT_KEY_INVALID' })
            await persist(secret)
        }
        if (legacy !== undefined) {
            if (!externalSecret && legacy.trim() !== secret.trim()) throw Object.assign(new Error('Stored and legacy keys differ'), { code: 'JWT_KEY_MIGRATION_CONFLICT' })
            clearLegacySecret(options.legacyConfigPath)
        }
        return externalSecret || secret
    }

    return {
        get(): Promise<string> {
            operation ??= withLock(load).catch(error => {
                operation = undefined
                const code = (error as NodeJS.ErrnoException)?.code
                const wrapped = new Error(code?.startsWith('JWT_') ? code : 'JWT_KEY_STORAGE_FAILED', { cause: error })
                throw Object.assign(wrapped, {
                    code: code?.startsWith('JWT_') ? code : 'JWT_KEY_STORAGE_FAILED'
                })
            })
            return operation
        },
        async reset(): Promise<string> {
            operation = undefined
            return withLock(async () => {
                fs.rmSync(options.storagePath, { force: true })
                clearLegacySecret(options.legacyConfigPath)
                const secret = randomBytes(48).toString('hex')
                await persist(secret)
                operation = Promise.resolve(secret)
                return secret
            })
        }
    }
}
