// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { sourceFiles } from './sourceFiles'

/**
 * DATA-3 guard: no File System Access API picker may exist anywhere in `src/`.
 * Files leave the app as downloads and enter it through a file input.
 */

const FORBIDDEN = /show(?:SaveFile|OpenFile|Directory)Picker/
const srcDir = path.resolve(import.meta.dirname, '..')
const self = path.resolve(import.meta.filename)

describe('DATA-3 guard', () => {
  it('src contains no File System Access picker call', () => {
    const offenders = sourceFiles(srcDir)
      .filter((file) => path.resolve(file) !== self)
      .filter((file) => FORBIDDEN.test(readFileSync(file, 'utf-8')))
    expect(offenders).toEqual([])
  })
})
