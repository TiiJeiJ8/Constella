"""Shared explicit context for evidence Python commands; importing never writes files."""
import argparse
import json
import os
from pathlib import Path

def load_context():
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument('--context')
    args, _ = parser.parse_known_args()
    value = args.context or os.environ.get('CONSTELLA_REVIEW_CONTEXT')
    if not value:
        raise SystemExit('Pass --context=<absolute context.json> or CONSTELLA_REVIEW_CONTEXT')
    file = Path(value)
    if not file.is_absolute():
        raise SystemExit('Context path must be absolute')
    context = json.loads(file.read_text(encoding='utf-8-sig'))
    for name in ['base', 'deliver', 'workspace']:
        if not Path(context[name]).is_absolute():
            raise SystemExit(f'Context {name} must be absolute')
    context['contextFile'] = str(file.resolve())
    return context
