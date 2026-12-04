---
'@ogygia/core': patch
---

The tag walk reads `<select>` the way browsers now parse it: a select walls off `<p>` and `</div>`, and `<input>`, `<select>`, `<option>`, `<optgroup>`, `<hr>` and `</select>` close what the browser closes.
