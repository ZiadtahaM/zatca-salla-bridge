NotoSansArabic-Regular.ttf

Noto Sans Arabic, Copyright 2015-2020 Google LLC, licensed under the SIL Open
Font License 1.1 (https://scripts.sil.org/OFL). The Debian packaging copyright
record for the font is kept in NotoSansArabic-LICENSE.txt.

It is embedded in generated invoice PDFs because the built-in PDF fonts cannot
draw Arabic: with Helvetica the seller name and document title came out as
Latin-1 mojibake. Point PDF_ARABIC_FONT_PATH at another TTF to override it.
