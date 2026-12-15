"""Create the offline archive outside the source folder and verify every byte."""
import hashlib
import json
import os
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

from review_context import load_context
context = load_context()
workspace = Path(context['workspace'])
delivery = Path(context['deliver'])
archive_root = Path(context['base']) / 'exports'
archive_root.mkdir(parents=True, exist_ok=True)
archive = archive_root / (context['batchId'] + '.zip')
prefix = context['batchId']
proof_file = archive.with_suffix('.zip.verification.json')
assert not archive.exists(), 'Do not overwrite an existing delivered archive.'
manifest = json.loads((delivery / 'files.json').read_text('utf-8'))
listed = {f['path']: f for f in manifest['files']}
actual = {f.relative_to(delivery).as_posix(): f for f in delivery.rglob('*') if f.is_file()}
assert set(actual) == set(listed) | {'files.json'}
for name, item in listed.items():
    data = actual[name].read_bytes()
    assert len(data) == item['bytes'] and hashlib.sha256(data).hexdigest() == item['sha256'], name

# Keep the independent extraction outside the already deep batch directory.
# Windows Python may still enforce MAX_PATH even when Node accepted the source.
extracted = Path(context['web']) / '.cache' / 'review-extracted' / uuid.uuid4().hex[:12]
longest_target = max(len(str(extracted / prefix / name)) for name in actual)
assert os.name != 'nt' or longest_target < 260, (
    f'Independent extraction needs a shorter workspace path: longest target {longest_target} characters')

with zipfile.ZipFile(archive, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as output:
    for name, file in sorted(actual.items()):
        output.write(file, arcname=prefix + '/' + name)

extracted.mkdir(parents=True, exist_ok=False)
with zipfile.ZipFile(archive) as package:
    assert package.testzip() is None
    assert set(package.namelist()) == {prefix + '/' + name for name in actual}
    for item in package.infolist():
        relative = PurePosixPath(item.filename)
        assert not relative.is_absolute() and '..' not in relative.parts
        target = extracted.joinpath(*relative.parts).resolve()
        assert target.is_relative_to(extracted.resolve())
        data = package.read(item)
        original = actual[str(relative.relative_to(prefix))]
        assert hashlib.sha256(data).digest() == hashlib.sha256(original.read_bytes()).digest(), item.filename
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)

sha = hashlib.sha256(archive.read_bytes()).hexdigest()
archive.with_suffix('.zip.sha256').write_text(f'{sha}  {archive.name}\n', encoding='utf-8')
result = {'at': datetime.now(timezone.utc).isoformat(), 'passed': True,
          'batch': context['batchId'], 'archive': archive.name,
          'archiveBytes': archive.stat().st_size, 'sha256': sha,
          'files': len(actual), 'exactFileSet': True, 'crc': True, 'everyFileSha256': True,
          'longestExtractedPathCharacters': longest_target,
          'extractedDelivery': str(extracted / prefix),
          'offlineExtractedBrowserVerification': 'pending separate read-only actual run'}
proof_file.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(result, ensure_ascii=False))
