# Small Inter files

These four files hold plain English text and its usual marks, cut from the full Latin files in the `Portfolio_Fonts` static resource. The static site loads them first, so the main text of a page waits for about 12 KB a weight and not 24 KB. The full files still serve every other character. `web/build/small-fonts.mjs` puts both in the stylesheet.

I made them with fontTools 4.66.1, once for each weight (400, 500, 600 and 700), from the repo root:

```bash
pyftsubset packages/portfolio-site/main/default/staticresources/Portfolio_Fonts/inter-latin-400-normal.woff2 --unicodes="U+0020-007E,U+00A0,U+00A7,U+00A9,U+00B7,U+2013-2014,U+2018-2019,U+201C-201D,U+2022,U+2026,U+2212" --layout-features=calt,ccmp,kern,tnum --name-IDs=0,1,2,13,14 --flavor=woff2 --output-file=web/src/fonts/inter-core-400-normal.woff2
```

To add a character, add it to the command, then to `CORE_RANGE` and out of `REST_RANGE` in `web/build/small-fonts.mjs`. `web/test/small-fonts.test.mjs` reads the files and fails when the lists and the files disagree.

`tnum` is there for the lined up figures (`font-variant-numeric: tabular-nums`). A style that asks for another font feature needs it added to the command too.

Inter is under the SIL Open Font License 1.1, in [Inter-OFL.txt](Inter-OFL.txt).
