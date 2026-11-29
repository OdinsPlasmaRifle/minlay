import { resolve } from 'path'

// minlay [--key <string>] [--file <n>] [--page <n>] <path>...
//
// This is the contract other programs launch minlay with, so it is parsed by
// hand and kept small. Unknown switches are ignored rather than rejected:
// Chromium and Electron add their own to argv.

export interface LaunchArgs {
  /** Absolute paths, in reading order. */
  paths: string[]
  key?: string
  file?: number
  page?: number
}

const VALUE_OPTIONS = ['--key', '--file', '--page'] as const
type ValueOption = (typeof VALUE_OPTIONS)[number]

function toIndex(value: string): number | undefined {
  return /^\d+$/.test(value) ? parseInt(value, 10) : undefined
}

export function parseArgs(argv: string[], cwd: string): LaunchArgs {
  const args: LaunchArgs = { paths: [] }

  const assign = (option: ValueOption, value: string): void => {
    if (option === '--key') args.key = value
    else if (option === '--file') args.file = toIndex(value)
    else args.page = toIndex(value)
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]

    // Everything after a bare `--` is a path, even if it starts with a dash.
    if (arg === '--') {
      for (const rest of argv.slice(i + 1)) args.paths.push(resolve(cwd, rest))
      break
    }

    const option = VALUE_OPTIONS.find((o) => arg === o || arg.startsWith(o + '='))
    if (option) {
      if (arg === option) {
        if (i + 1 < argv.length) assign(option, argv[++i])
      } else {
        assign(option, arg.slice(option.length + 1))
      }
      continue
    }

    if (arg.startsWith('-')) continue
    args.paths.push(resolve(cwd, arg))
  }

  return args
}
