import json
from pathlib import Path

from pelican import signals


def write_manifest(generator, writer):
    published = [*generator.articles, *generator.translations]
    slugs = sorted({article.slug for article in published if article.save_as})
    manifest = (
        Path(writer.output_path)
        / generator.settings['THEME_STATIC_DIR']
        / 'data'
        / 'published-slugs.json'
    )
    manifest.parent.mkdir(parents=True, exist_ok=True)
    manifest.write_text(json.dumps(slugs, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def register():
    signals.article_writer_finalized.connect(write_manifest)
