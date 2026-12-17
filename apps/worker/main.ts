import { claim, perform, tick } from './engine'
const worker = 'W' + process.argv[2] + '-' + process.pid
let active = 0
setInterval(() => {
  try {
    if (active < 4) {
      const j = claim(worker)
      if (j) {
        active++
        perform(j)
          .catch(console.error)
          .finally(() => active--)
      }
    }
  } catch (e) {
    console.error(e)
  }
}, 80)
setInterval(() => {
  try {
    tick(worker)
  } catch (e) {
    console.error(e)
  }
}, 1000)
console.log('Worker', worker)
