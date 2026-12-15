import json
from pathlib import Path
from PIL import Image

from review_context import load_context
context = load_context()
base = Path(context['base'])
deliver = Path(context['deliver'])
requests = [('canvas', 'HOVER-001', 'HOVER-005'), ('graph', 'GRAPH-002', 'GRAPH-003'),
            ('shell-diagnostics', 'SHELL-143', 'SHELL-143'),
            ('assets-properties', 'IMAGE-006', 'IMAGE-007')]
for requested_group, first, last in requests:
  for group in sorted({p.name[:-13] for p in (deliver / 'records').glob('*-capture.json') if p.name[:-13] == requested_group or p.name.startswith(requested_group + '--')}):
    record_file = deliver / 'records' / (group + '.json')
    capture_file = deliver / 'records' / (group + '-capture.json')
    if not record_file.exists() or not capture_file.exists():
        continue
    entries = json.loads(record_file.read_text('utf-8'))['entries']
    begin = next((x for x in entries if x['id'] == first), None)
    end = next((x for x in entries if x['id'] == last), None)
    if not begin or not end or begin['status'] != 'observed' or end['status'] != 'observed':
        continue
    capture = json.loads(capture_file.read_text('utf-8'))
    meta = Path(capture.get('sourceBase', str(base))) / capture['rawFrames'] / '../frames.json'
    frames = json.loads(meta.read_text('utf-8'))['frames']
    start = max(0, begin['start'] - .25)
    stop = min(end['end'] + .5, start + 12)
    images, index = [], 0
    count = max(2, round((stop-start)*8))
    for k in range(count):
        at = start + k/8
        while index+1 < len(frames) and frames[index+1]['t'] <= at:
            index += 1
        with Image.open(frames[index]['file']) as image:
            images.append(image.convert('RGB').resize((960, 600), Image.Resampling.LANCZOS)
                          .quantize(colors=256, method=Image.Quantize.MEDIANCUT))
    out = deliver / 'media' / group / 'key-flow.gif'
    images[0].save(out, save_all=True, append_images=images[1:], duration=125, loop=0,
                   optimize=False, disposal=2)
    with Image.open(out) as decoded:
        assert decoded.size == (960, 600) and decoded.n_frames >= 2
        frame_count = decoded.n_frames
    proof = {'file': out.relative_to(deliver).as_posix(), 'passed': True,
             'group': group, 'first': first, 'last': last, 'start': start, 'end': stop,
             'capture': capture['rawFrames'], 'captureIdentity': capture.get('captureIdentity', str(capture.get('sourceBase', base)) + ':' + capture['rawFrames']), 'frames': frame_count,
             'size': [960, 600], 'inputSize': [1280, 800],
             'source': 'Actual captured Chromium frames; proportional resize and GIF palette encoding only; no added product content.'}
    (deliver / 'records' / (group+'-gif.json')).write_text(json.dumps(proof, ensure_ascii=False, indent=2), 'utf-8')
    print(group, frame_count, out.stat().st_size)
