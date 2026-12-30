// Bundle the demo as one offline HTML file. Release builds keep the regular Vite output.
import { readFileSync, writeFileSync } from 'node:fs'
const read = (p) => readFileSync('dist/' + p, 'utf8')
const file = read('index.html')
  .replace(
    /<script type="module" crossorigin src="\.\/([^"]+)"><\/script>/,
    (_, src) =>
      '<script type="module">' +
      read(src).replaceAll('</script', '<\\/script') +
      '</script>',
  )
  .replace(
    /<link rel="stylesheet" crossorigin href="\.\/([^"]+)">/,
    (_, src) => '<style>' + read(src) + '</style>',
  )
writeFileSync('transit-preview.html', file)
