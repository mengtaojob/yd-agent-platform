import { readFileSync } from 'node:fs'

export function compile(solc, filename = 'Nexus.sol') {
  const source = readFileSync('contracts/' + filename, 'utf8')
  const output = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: 'Solidity',
        sources: { [filename]: { content: source } },
        settings: {
          optimizer: { enabled: true, runs: 200 },
          evmVersion: 'cancun',
          outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
        },
      }),
      { import: (name) => ({ contents: readFileSync('node_modules/' + name, 'utf8') }) },
    ),
  )
  if (output.errors?.some((e) => e.severity === 'error'))
    throw Error(output.errors.map((e) => e.formattedMessage).join('\n'))
  return output.contracts[filename]
}
