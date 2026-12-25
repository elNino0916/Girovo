"""The update window's two fonts, cut from the app's own (shell/fonts, Google
Sans Flex, SIL Open Font License 1.1, https://openfontlicense.org): GDI+ reads
neither woff2 nor variable fonts, so each weight is its own small TrueType file.

    python src-tauri/update-helper/fonts/make.py     (needs fonttools and brotli)
"""
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

HERE = Path(__file__).parent
SOURCE = HERE.parent.parent / 'shell' / 'fonts' / 'google-sans-flex-latin.woff2'
# German and English, and any name or number in between: Latin-1 and the typographic marks.
CHARS = [*range(0x20, 0x7F), *range(0xA0, 0x100), 0x2013, 0x2018, 0x2019, 0x201C, 0x201D, 0x201E, 0x2026]

for file, family, weight, size in (('text.ttf', 'Girovo Update', 400, 14), ('medium.ttf', 'Girovo Update Medium', 500, 18)):
    font = instancer.instantiateVariableFont(TTFont(SOURCE), {'wght': weight, 'opsz': size})
    options = subset.Options(layout_features=[], hinting=False, name_IDs=[0, 1, 2, 4, 6, 13, 14])
    cut = subset.Subsetter(options)
    cut.populate(unicodes=CHARS)
    cut.subset(font)
    # STAT would give the family another name ("Girovo Update 14pt"), which card.rs would not find.
    for table in ('STAT', 'BASE', 'GDEF', 'GPOS', 'GSUB'):
        if table in font:
            del font[table]
    for name_id, text in ((1, family), (2, 'Regular'), (4, family), (6, family.replace(' ', ''))):
        font['name'].setName(text, name_id, 3, 1, 0x409)
        font['name'].setName(text, name_id, 1, 0, 0)
    font['OS/2'].usWeightClass = 400
    font['OS/2'].fsSelection = 0x40
    font['head'].macStyle = 0
    font.flavor = None
    font.save(HERE / file)
    print(file, (HERE / file).stat().st_size, 'bytes')
