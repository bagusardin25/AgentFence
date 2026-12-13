# Third-party page assets

The claat export in `../secure-resource-manager-secpol/index.html` loads these files from `../js/`,
as every codelab on https://qnx.github.io/codelabs/ does. They are unmodified copies of
`docs/js/` in https://github.com/qnx/codelabs (commit eaddbfb), so that this folder can be
served on its own (GitHub Pages, a static host). They are not covered by this repository's
MIT license:

| File | Origin | License |
|---|---|---|
| `codelab-elements.js`, `codelab-elements.css` | Google codelab-elements (googlecodelabs/tools), Copyright 2018 Google Inc. | Apache License 2.0 |
| `prettify.js` | Google code-prettify, Copyright 2006 Google Inc. | Apache License 2.0 |
| `custom-elements.min.js`, `native-shim.js` | Polymer webcomponents polyfills, Copyright 2016 The Polymer Project Authors | BSD-style, http://polymer.github.io/LICENSE.txt |

A pull request to qnx/codelabs does not need this folder: that repository already has it.
