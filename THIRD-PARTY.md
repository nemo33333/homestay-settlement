# Bundled libraries

- `app/vendor/jszip.min.js`: JSZip, retained from the existing offline Excel exporter; license notice is in the file.
- `vendor/xlrd`: xlrd 2.0.2, from https://pypi.org/project/xlrd/2.0.2/, BSD license included at `vendor/xlrd/LICENSE`. Reads legacy `.xls` reports without executing macros. It is bundled so Windows, Mac and NAS users do not need pip or an additional download. The upload route returns reservation identity/date/unit fields only and does not save the original file.

The xlwt writer used to generate synthetic test fixtures is a developer-only dependency in the ignored analysis folder; it is not part of the application or deployment.
