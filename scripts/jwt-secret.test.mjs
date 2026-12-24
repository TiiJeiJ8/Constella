import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createJwtSecretManager } from '../electron/jwtSecret.ts'

const secret = 'synthetic-jwt-secret-for-storage-test-1234567890'

function safeStorage() {
    return {
        isAsyncEncryptionAvailable: async () => true,
        getSelectedStorageBackend: () => 'unknown',
        encryptStringAsync: async value => Buffer.from(value, 'utf8').map(byte => byte ^ 0xa5),
        decryptStringAsync: async value => ({
            shouldReEncrypt: false,
            result: Buffer.from(value).map(byte => byte ^ 0xa5).toString('utf8')
        })
    }
}

function fixture() {
    const directory = fs.mkdtempSync(path.join(process.cwd(), '.cache', 'jwt-secret-test-'))
    const storagePath = path.join(directory, 'jwt-key-v1.json')
    const legacyConfigPath = path.join(directory, 'config.local.yaml')
    return {
        directory,
        storagePath,
        legacyConfigPath,
        manager: createJwtSecretManager({ storagePath, legacyConfigPath, safeStorage: safeStorage() })
    }
}

test('migrates legacy plaintext and restores the encrypted secret', async () => {
    const current = fixture()
    try {
        fs.writeFileSync(current.legacyConfigPath, 'jwt:\n  secret: ' + secret + '\n')
        assert.equal(await current.manager.get(), secret)
        assert.equal(await current.manager.get(), secret)
        assert.equal(fs.readFileSync(current.legacyConfigPath, 'utf8').includes(secret), false)
        assert.equal(fs.readFileSync(current.storagePath, 'utf8').includes(secret), false)
    } finally {
        fs.rmSync(current.directory, { recursive: true, force: true })
    }
})

test('resets the key only after the caller requests a new key', async () => {
    const current = fixture()
    try {
        const first = await current.manager.get()
        const second = await current.manager.reset()
        assert.notEqual(second, first)
        assert.equal(await current.manager.get(), second)
    } finally {
        fs.rmSync(current.directory, { recursive: true, force: true })
    }
})

test('rejects a damaged encrypted key file without generating a replacement', async () => {
    const current = fixture()
    try {
        fs.writeFileSync(current.storagePath, '{ damaged')
        await assert.rejects(current.manager.get(), error => error.code === 'JWT_KEY_DECRYPT_FAILED')
        assert.equal(fs.readFileSync(current.storagePath, 'utf8'), '{ damaged')
    } finally {
        fs.rmSync(current.directory, { recursive: true, force: true })
    }
})
