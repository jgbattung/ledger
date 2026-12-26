// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { SetType } from '@/db/types'
import { sourceFiles } from './sourceFiles'

/**
 * LOG-16 guard: sets are strictly warm-up or working. No superset, drop set,
 * myo-rep or failure-set concept may exist anywhere in `src/`.
 */

type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false
const setTypeIsExact: Equals<SetType, 'warmup' | 'working'> = true

const FORBIDDEN = /super-?set|drop[ -]?set|myo-?rep|failure[ -]?set/i
const srcDir = path.resolve(import.meta.dirname, '..')
const self = path.resolve(import.meta.filename)

describe('LOG-16 guard', () => {
  it('SetType is exactly warmup | working', () => {
    expect(setTypeIsExact).toBe(true)
  })

  it('src contains no superset, drop set, myorep or failure-set concepts', () => {
    const offenders = sourceFiles(srcDir)
      .filter((file) => path.resolve(file) !== self)
      .filter((file) => FORBIDDEN.test(readFileSync(file, 'utf-8')))
    expect(offenders).toEqual([])
  })
})
