const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { getRawHeader } = require('@electron/asar')
const { WinPackager } = require('electron-builder')
const { Data, NtExecutable, NtExecutableResource, Resource } = require('resedit')

function resources(file, readOnly = false) {
    const executable = NtExecutable.from(fs.readFileSync(file), { ignoreCert: readOnly })
    const resource = NtExecutableResource.from(executable)
    const versions = Resource.VersionInfo.fromEntries(resource.entries)
    const icons = Resource.IconGroupEntry.fromEntries(resource.entries)
    assert.equal(versions.length, 1)
    assert.equal(icons.length, 1)
    const languages = versions[0].getAllLanguagesForStringValues()
    assert.equal(languages.length, 1)
    return { executable, resource, version: versions[0], language: languages[0], group: icons[0] }
}

function checkResources(file, icon, product, version) {
    const { resource, group } = resources(file, true)
    const expected = Data.IconFile.from(fs.readFileSync(icon)).icons.map(item => item.data)
    const digest = item => createHash('sha256').update(Buffer.from(item.bin || item.generate())).digest('hex')
    const icons = group.getIconItemsFromEntries(resource.entries).map(digest)
    assert.ok(icons.length)
    assert.deepEqual(icons, expected.map(digest), 'Unexpected application icon')
    const integrity = resource.entries.filter(item => item.type === 'INTEGRITY' && item.id === 'ELECTRONASAR')
    assert.equal(integrity.length, 1)
    const archive = 'resources\\app.asar'
    const header = getRawHeader(path.join(path.dirname(file), archive)).headerString
    const value = createHash('sha256').update(header).digest('hex')
    assert.deepEqual(JSON.parse(Buffer.from(integrity[0].bin).toString()), [{ file: archive, alg: 'SHA256', value }])
    const command = '[Diagnostics.FileVersionInfo]::GetVersionInfo($env:CONSTELLA_CHECK_FILE) | Select-Object ProductName,FileDescription,FileVersion,ProductVersion,OriginalFilename | ConvertTo-Json -Compress'
    const info = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
        windowsHide: true, encoding: 'utf8', env: { ...process.env, CONSTELLA_CHECK_FILE: file }
    }))
    assert.equal(info.ProductName, product)
    assert.equal(info.FileDescription, product)
    assert.equal(info.OriginalFilename, path.basename(file))
    for (const field of ['FileVersion', 'ProductVersion']) assert.equal(info[field].replace(/^(\d+\.\d+\.\d+)\.0$/, '$1'), version)
    return { ...info, icons, asarHeader: value }
}

class WindowsPackager extends WinPackager {
    async signAndEditResources(file, arch, outDir, internalName, requestedExecutionLevel) {
        assert.ok(!requestedExecutionLevel || requestedExecutionLevel === 'asInvoker')
        const icon = await this.getIconPath()
        const { productName, companyName, copyright, version } = this.appInfo
        const number = version.replace(/^v/, '')
        const { executable, resource, group, version: metadata, language } = resources(file)
        metadata.setFileVersion(number, language.lang)
        metadata.setProductVersion(number, language.lang)
        metadata.setStringValues(language, { ProductName: productName, FileDescription: productName, InternalName: internalName,
            CompanyName: companyName || productName, OriginalFilename: path.basename(file), LegalCopyright: copyright })
        metadata.outputToResourceEntries(resource.entries)
        const images = Data.IconFile.from(fs.readFileSync(icon)).icons.map(item => item.data)
        Resource.IconGroupEntry.replaceIconsForResource(resource.entries, group.id, group.lang, images)
        resource.outputResource(executable)
        fs.writeFileSync(file, Buffer.from(executable.generate()))
        await this.signIf(file)
        this.verified = checkResources(file, icon, productName, number)
    }
}

module.exports = { WindowsPackager, checkResources }
