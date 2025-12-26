import { describe, expect, it } from 'vitest'
import { detectLanguageFromFile, LANGUAGES } from '../utils/languages'

describe('detectLanguageFromFile', () => {
  it('maps JavaScript, Python, C++, and Java extensions accurately', () => {
    expect(detectLanguageFromFile('index.js').id).toBe('javascript')
    expect(detectLanguageFromFile('module.mjs').id).toBe('javascript')
    expect(detectLanguageFromFile('solver.py').id).toBe('python')
    expect(detectLanguageFromFile('graph.cpp').id).toBe('cpp')
    expect(detectLanguageFromFile('algo.cc').id).toBe('cpp')
    expect(detectLanguageFromFile('helper.hpp').id).toBe('cpp')
    expect(detectLanguageFromFile('Main.java').id).toBe('java')
  })

  it('defaults unknown filenames to JavaScript', () => {
    expect(detectLanguageFromFile('README.txt')).toBe(LANGUAGES.javascript)
  })
})
