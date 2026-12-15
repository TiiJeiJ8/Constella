"""Read packaged evidence bytes; no product interaction or product changes."""
import json
import hashlib
import re
from datetime import datetime, timezone
from pathlib import Path
from PIL import Image
from pypdf import PdfReader

from review_context import load_context
context = load_context()
delivery = Path(context['deliver'])
pdfs = []
for file in sorted(delivery.rglob('*.pdf')):
    reader = PdfReader(file)
    assert len(reader.pages) > 0, (file.name, 'PDF contains no pages')
    text = '\n'.join(page.extract_text() or '' for page in reader.pages)
    box = reader.pages[0].mediabox
    width, height = float(box.width), float(box.height)
    relative = file.relative_to(delivery).as_posix()
    artifact = {'file': relative, 'pages': len(reader.pages),
                'pagePoints': [width, height], 'bytes': file.stat().st_size,
                'sha256': hashlib.sha256(file.read_bytes()).hexdigest(),
                'textCharacters': len(text), 'textPreview': text[:1600],
                'scope': 'All pages parsed and text extracted from the actual PDF bytes.'}
    snapshot = re.search(r'(?:^|/)artifacts/pdf-snapshot-boundary/output-([123])\.pdf$', relative)
    if snapshot:
        i = int(snapshot.group(1))
        required = ['并发快照甲', '并发快照乙', '并发快照丙'][i-1]
        assert required in text, (relative, 'original source text missing')
        assert '请求发出后修改' not in text, (relative, 'post-request mutation leaked')
        for other in ['并发快照甲', '并发快照乙', '并发快照丙']:
            assert other == required or other not in text, (relative, 'mixed source text')
        assert (width > height) if i == 1 else (height > width)
        artifact.update({'sourceTextPreserved': True, 'mixedSourceText': False,
                         'snapshotOrientationMatched': True,
                         'scope': 'Controlled renderer adapter snapshot: source isolation and requested orientation checked in actual PDF bytes; no native print/save acceptance.'})
    pdfs.append(artifact)

images = []
for file in sorted(delivery.rglob('*.png')):
    with Image.open(file) as image:
        size = list(image.size)
        image.verify()
    with Image.open(file) as image:
        image.load()
    images.append({'file': file.relative_to(delivery).as_posix(), 'size': size})
gifs = []
for file in sorted(delivery.rglob('*.gif')):
    with Image.open(file) as image:
        frames = image.n_frames
        for i in range(frames):
            image.seek(i)
            image.load()
        gifs.append({'file': file.relative_to(delivery).as_posix(),
                     'size': list(image.size), 'frames': frames})

result = {'at': datetime.now(timezone.utc).isoformat(), 'passed': True,
          'scope': 'Every packaged PDF parsed and all packaged PNG/GIF decoded. Recognized snapshot artifacts additionally assert source isolation and orientation. Byte parsing alone does not establish native save, IPC or browser-print acceptance; each artifact retains its recorded delivery method.',
          'pdfs': pdfs, 'pngCount': len(images), 'pngs': images, 'gifs': gifs}
import sys
out = (delivery / 'verification/media-byte-validation.json') if '--write-delivery' in sys.argv else Path(context['verificationRoot']) / 'media-byte-validation.json'
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps({'passed': True, 'pdfs': len(pdfs), 'pngs': len(images), 'gifs': len(gifs)}))
