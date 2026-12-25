import { readFileSync } from 'node:fs'

/** 通过编译器 solc 编译 contracts 中的 filename，返回各合约的 ABI 与部署字节码。 */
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
