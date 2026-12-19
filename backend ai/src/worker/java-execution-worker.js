import { randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import express from 'express'
import { javaEvaluationCases } from '../data/evaluation-cases.js'

const JAVA_IMAGE = 'eclipse-temurin:21-jdk-jammy'
const MAX_SOURCE_BYTES = 24000
const MAX_CASES = 16
const MAX_WALL_TIME_MS = 8000
const MAX_MEMORY_MB = 256
const MAX_OUTPUT_BYTES = 16000

export class WorkerInputError extends Error {}

export class WorkerUnavailableError extends Error {
  constructor(code = 'SANDBOX_UNAVAILABLE') {
    super('The isolated Java worker is unavailable.')
    this.code = code
  }
}

export function runDockerCommand(args, { timeoutMs = 5000, maxOutputBytes = MAX_OUTPUT_BYTES } = {}) {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let outputBytes = 0
    let timedOut = false
    let outputLimit = false
    const child = spawn('docker', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const timeout = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)

    const collect = (target) => (chunk) => {
      outputBytes += chunk.length
      if (outputBytes > maxOutputBytes) {
        outputLimit = true
        child.kill('SIGKILL')
        return
      }
      if (target === 'stdout') stdout += chunk.toString('utf8')
      else stderr += chunk.toString('utf8')
    }

    child.stdout.on('data', collect('stdout'))
    child.stderr.on('data', collect('stderr'))
    child.on('error', () => {
      clearTimeout(timeout)
      resolve({ exitCode: null, stdout, stderr, timedOut, outputLimit, failedToStart: true })
    })
    child.on('close', (exitCode) => {
      clearTimeout(timeout)
      resolve({ exitCode, stdout, stderr, timedOut, outputLimit, failedToStart: false })
    })
  })
}

function validatedCases(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw new WorkerInputError('Request body must be a JSON object.')
  }
  if (request.language !== 'java') {
    throw new WorkerInputError('This Java evaluator requires language=java.')
  }
  const entrypointMethod = (request.entrypoint || '').match(/^Solution\.([A-Za-z][A-Za-z0-9]*)\(/)?.[1]
  if (!entrypointMethod || typeof request.methodName !== 'string' || request.methodName !== entrypointMethod) {
    throw new WorkerInputError('The requested Java entrypoint is not supported.')
  }
  if (typeof request.source !== 'string' || !request.source.trim() || Buffer.byteLength(request.source, 'utf8') > MAX_SOURCE_BYTES) {
    throw new WorkerInputError('Java source must contain 1 to 24000 UTF-8 bytes.')
  }
  if (!Array.isArray(request.testCases) || request.testCases.length < 1 || request.testCases.length > MAX_CASES) {
    throw new WorkerInputError('The evaluation case list is invalid.')
  }

  const cases = request.testCases.map((testCase) => {
    if (
      !['sample', 'additional'].includes(testCase?.visibility) ||
      !testCase.input ||
      !(['string', 'number', 'boolean'].includes(typeof testCase.expected))
    ) {
      throw new WorkerInputError('The evaluation case data is invalid.')
    }
    return { input: testCase.input, expected: String(testCase.expected) }
  })

  return {
    source: request.source,
    cases,
    wallTimeMs: request.limits?.wallTimeMs,
    methodName: request.methodName,
  }
}

function javaLiteral(value) {
  if (Array.isArray(value)) return `new int[]{${value.map((item) => item === null ? '-2147483648' : javaLiteral(item)).join(',')}}`
  if (typeof value === 'string') return JSON.stringify(value)
  if (value === null) return 'null'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return String(value)
  throw new Error('Unsupported Java fixture input')
}

function javaArgs(input, entrypoint) {
  const signature = entrypoint.match(/\((.*)\)$/)?.[1] || ''
  const types = signature.split(',').map((value) => value.trim()).filter(Boolean)
  const arrays = Object.values(input).filter(Array.isArray)
  const scalars = Object.values(input).filter((value) => !Array.isArray(value))
  let arrayIndex = 0
  let scalarIndex = 0

  return types.map((type) => {
    if (type === 'String') {
      const value = typeof input.s === 'string' ? input.s : scalars.find((item) => typeof item === 'string') ?? ''
      return { type, expression: javaLiteral(value) }
    }
    if (type === 'int') {
      const value = scalars.slice(scalarIndex).find((item) => Number.isInteger(item))
      scalarIndex += 1
      return { type, expression: javaLiteral(value ?? 0) }
    }
    if (type.includes('int[]')) {
      const value = arrays[arrayIndex]
      arrayIndex += 1
      return { type: 'int[]', expression: javaLiteral(value ?? []) }
    }
    if (type.includes('ListNode') || type.includes('TreeNode')) {
      const value = Array.isArray(input.values) ? input.values : arrays[0] || []
      const nodeType = type.includes('ListNode') ? 'Harness.ListNode' : 'Harness.TreeNode'
      const builder = type.includes('ListNode') ? 'buildList' : 'buildTree'
      return { type: nodeType, expression: `${builder}(${javaLiteral(value)})` }
    }
    return { type, expression: javaLiteral(scalars[scalarIndex++] ?? null) }
  })
}

function buildEvaluatorSource(cases, marker, evaluatorName, methodName, entrypoint) {
  const caseCode = cases.map(({ input }, index) => {
    const args = javaArgs(input, entrypoint)
    const declarations = args.map((arg, argIndex) => {
      if (arg.type === 'Harness.ListNode') return `Harness.ListNode arg${argIndex} = buildList(${javaLiteral(input.values || [])});`
      if (arg.type === 'Harness.TreeNode') return `Harness.TreeNode arg${argIndex} = buildTree(${javaLiteral(input.values || [])});`
      if (arg.type === 'int[]') return `int[] arg${argIndex} = ${arg.expression};`
      if (arg.type === 'String') return `String arg${argIndex} = ${arg.expression};`
      return `${arg.type} arg${argIndex} = ${arg.expression};`
    }).join('\n')
    const argNames = args.map((_arg, argIndex) => `arg${argIndex}`).join(', ')
    return `case${index}: {\n${declarations}\n    Object result = invoke${methodName}(${argNames});\nString actual = normalize(result${args.length ? ', ' + argNames : ''});\nString expected = normalizeExpected(${javaLiteral(cases[index].expected)});\nresultBits.append(actual.equals(expected) ? '1' : '0');\n}\n`
  }).join('\n')

  return `import java.lang.reflect.*; import java.util.*;
final class ${evaluatorName} {
  static Harness.ListNode buildList(int[] values) { if(values.length==0)return null; Harness.ListNode head=new Harness.ListNode(values[0]); Harness.ListNode tail=head; for(int i=1;i<values.length;i++){tail.next=new Harness.ListNode(values[i]);tail=tail.next;} return head; }
  static Harness.TreeNode buildTree(int[] values) { if(values.length==0)return null; Harness.TreeNode[] nodes=new Harness.TreeNode[values.length]; for(int i=0;i<values.length;i++) if(values[i]!=-2147483648) nodes[i]=new Harness.TreeNode(values[i]); for(int i=0;i<values.length;i++){if(nodes[i]==null)continue;int l=2*i+1,r=2*i+2;if(l<values.length&&nodes[l]!=null)nodes[i].left=nodes[l];if(r<values.length&&nodes[r]!=null)nodes[i].right=nodes[r];} return nodes[0]; }
  static Harness.ListNode argList(String ignored) { return null; }
  static Object invoke${methodName}(Object... args) throws Exception {
    Method method=null;
    for(Method candidate:new Solution().getClass().getDeclaredMethods()){if(candidate.getName().equals(${javaLiteral(methodName)})){method=candidate;break;}}
    if(method==null)throw new NoSuchMethodException(${javaLiteral(methodName)});
    method.setAccessible(true);
    return method.invoke(new Solution(), args);
  }
  static String normalize(Object value, Object... args) {
    if(value!=null){ if(value instanceof Harness.ListNode){StringJoiner j=new StringJoiner(\", \", \"[\", \"]\");Harness.ListNode cur=(Harness.ListNode)value;while(cur!=null){j.add(String.valueOf(cur.val));cur=cur.next;}return j.toString().replace(\" \", \"\");} if(value instanceof int[])return Arrays.toString((int[])value).replace(\" \", \"\"); if(value instanceof boolean[])return Arrays.toString((boolean[])value).replace(\" \", \"\"); if(value instanceof Iterable){StringJoiner j=new StringJoiner(\", \", \"[\", \"]\");for(Object v:(Iterable<?>)value){j.add(String.valueOf(v));}return j.toString().replace(\" \", \"\");} return String.valueOf(value);}
    for(Object arg:args){if(arg instanceof int[])return Arrays.toString((int[])arg).replace(\" \", \"\");}
    return "null";
  }
  static String normalizeExpected(String value){return value.replace(\" \", \"\").replace(\"True\",\"true\").replace(\"False\",\"false\");}
  public static void main(String[] args) {
    StringBuilder resultBits=new StringBuilder("${marker}");
    try {
${caseCode}
    } catch(Throwable error){System.exit(23);return;}
    System.out.println(resultBits);
  }
}`
}

function safeCompileDiagnostic(output) {
  const line = output.match(/(?:Solution\.java|DsaEvaluator_[a-f0-9]+\.java):(\d+):\s*error:/)?.[1]
  const code = /cannot find symbol/i.test(output)
    ? 'CANNOT_FIND_SYMBOL'
    : /incompatible types/i.test(output)
      ? 'INCOMPATIBLE_TYPES'
      : /missing return statement/i.test(output)
        ? 'MISSING_RETURN'
        : 'SYNTAX_ERROR'
  return [{ code, line: line ? Number(line) : null }]
}

function availableTime(deadline) {
  return Math.max(1, deadline - Date.now())
}

export async function evaluateJavaRequest(request, {
  dockerCommand = runDockerCommand,
  tempDirectory = os.tmpdir(),
  nonceFactory = () => randomBytes(12).toString('hex'),
} = {}) {
  const { source, cases, wallTimeMs, methodName } = validatedCases(request)
  const deadline = Date.now() + Math.min(
    Number.isInteger(wallTimeMs) && wallTimeMs > 0 ? wallTimeMs : MAX_WALL_TIME_MS,
    MAX_WALL_TIME_MS
  )
  const directory = await mkdtemp(path.join(tempDirectory, 'dsa-java-'))
  const marker = `__DSA_RESULT_${nonceFactory()}__`
  const evaluatorName = `DsaEvaluator_${nonceFactory()}`
  const evaluatorPath = `${evaluatorName}.java`
  let containerId = ''

  try {
    await Promise.all([
      writeFile(path.join(directory, 'Solution.java'), source, { encoding: 'utf8', flag: 'wx' }),
      writeFile(path.join(directory, 'Harness.java'), `final class Harness {
  static class ListNode { int val; ListNode next; ListNode(int val){this.val=val;} }
  static class TreeNode { int val; TreeNode left, right; TreeNode(int val){this.val=val;} }
}
`, { encoding: 'utf8', flag: 'wx' }),
      writeFile(path.join(directory, evaluatorPath), buildEvaluatorSource(cases, marker, evaluatorName, methodName, request.entrypoint), { encoding: 'utf8', flag: 'wx' }),
    ])

    const create = await dockerCommand([
      'create',
      '--name', `dsa-java-${nonceFactory()}`,
      '--network', 'none',
      '--read-only',
      '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=64m',
      '--mount', `type=bind,source=${directory},target=/input,readonly`,
      '--memory', `${MAX_MEMORY_MB}m`,
      '--memory-swap', `${MAX_MEMORY_MB}m`,
      '--cpus', '0.5',
      '--pids-limit', '64',
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges',
      '--user', '10001:10001',
      '--workdir', '/tmp',
      '--env', 'HOME=/tmp',
      '--env', 'TMPDIR=/tmp',
      '--entrypoint', '/bin/sh',
      JAVA_IMAGE,
      '-c', 'while :; do sleep 3600; done',
    ], { timeoutMs: Math.min(5000, availableTime(deadline)), maxOutputBytes: 4096 })

    if (create.exitCode !== 0 || create.failedToStart || create.timedOut) {
      throw new WorkerUnavailableError('CONTAINER_CREATE_FAILED')
    }
    containerId = create.stdout.trim()
    if (!/^[a-f0-9]{12,64}$/i.test(containerId)) {
      throw new WorkerUnavailableError('CONTAINER_CREATE_FAILED')
    }

    const start = await dockerCommand(['start', containerId], {
      timeoutMs: Math.min(5000, availableTime(deadline)),
      maxOutputBytes: 4096,
    })
    if (start.exitCode !== 0 || start.failedToStart || start.timedOut) {
      throw new WorkerUnavailableError('CONTAINER_START_FAILED')
    }

    const compile = await dockerCommand([
      'exec', containerId, 'javac', '-proc:none', '-d', '/tmp',
      '/input/Harness.java', '/input/Solution.java', `/input/${evaluatorPath}`,
    ], { timeoutMs: availableTime(deadline), maxOutputBytes: MAX_OUTPUT_BYTES })
    if (compile.timedOut) return { status: 'timeout' }
    if (compile.outputLimit) {
      return { status: 'compile_error', diagnostics: [{ code: 'SYNTAX_ERROR', line: null }] }
    }
    if (compile.failedToStart || compile.exitCode === null) {
      throw new WorkerUnavailableError('COMPILER_START_FAILED')
    }
    if (compile.exitCode !== 0) {
      return { status: 'compile_error', diagnostics: safeCompileDiagnostic(`${compile.stdout}\n${compile.stderr}`) }
    }

    const execution = await dockerCommand([
      'exec', containerId, 'java', '-Xms16m', '-Xmx96m', '-XX:ActiveProcessorCount=1',
      '-cp', '/tmp', evaluatorName,
    ], { timeoutMs: availableTime(deadline), maxOutputBytes: MAX_OUTPUT_BYTES })
    if (execution.timedOut) return { status: 'timeout' }
    if (execution.outputLimit || execution.failedToStart || execution.exitCode !== 0) {
      return { status: 'runtime_error' }
    }

    const output = execution.stdout.split(/\r?\n/).find((line) => line.startsWith(marker))
    const resultString = output?.slice(marker.length)
    if (!resultString || !new RegExp(`^[01]{${cases.length}}$`).test(resultString)) {
      return { status: 'runtime_error' }
    }

    return {
      status: 'completed',
      results: [...resultString].map((passed) => ({ passed: passed === '1' })),
    }
  } finally {
    if (containerId) {
      await dockerCommand(['rm', '--force', containerId], { timeoutMs: 3000, maxOutputBytes: 4096 })
    }
    await rm(directory, { recursive: true, force: true })
  }
}

function parseRunInput(customInput) {
  if (customInput == null) return {}
  if (typeof customInput !== 'string') throw new WorkerInputError('Custom input must be a string.')
  const trimmed = customInput.trim()
  if (!trimmed) return {}
  if (Buffer.byteLength(trimmed, 'utf8') > 4096) throw new WorkerInputError('Custom input is too large.')

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new WorkerInputError('Custom input JSON must be an object.')
      }
      return parsed
    } catch (error) {
      if (error instanceof WorkerInputError) throw error
      throw new WorkerInputError('Custom input must be valid JSON or plain stdin text.')
    }
  }
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (!Array.isArray(parsed)) throw new WorkerInputError('Custom input array is invalid.')
      return { values: parsed }
    } catch (error) {
      if (error instanceof WorkerInputError) throw error
      throw new WorkerInputError('Custom input must be valid JSON or plain stdin text.')
    }
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean)
  if (tokens.length > 100000) throw new WorkerInputError('Custom input contains too many values.')
  if (tokens.every((token) => /^-?\d+$/.test(token))) {
    return { values: tokens.map((token) => Number(token)) }
  }
  return { s: trimmed }
}

export async function runJavaRequest(request, {
  dockerCommand = runDockerCommand,
  tempDirectory = os.tmpdir(),
  nonceFactory = () => randomBytes(12).toString('hex'),
} = {}) {
  if (!request || request.language !== 'java') {
    throw new WorkerInputError('This Run worker requires language=java.')
  }
  const fixture = javaEvaluationCases[request.assignmentId]
  if (!fixture) {
    throw new WorkerInputError('Run tests are not available for this assignment.')
  }
  if (request.entrypoint !== fixture.entrypoint ||
    (typeof request.methodName === 'string' && request.methodName !== fixture.methodName)) {
    throw new WorkerInputError('The requested Java entrypoint is not supported.')
  }
  if (typeof request.source !== 'string' || !request.source.trim() || Buffer.byteLength(request.source, 'utf8') > MAX_SOURCE_BYTES) {
    throw new WorkerInputError('Java source must contain 1 to 24000 UTF-8 bytes.')
  }
  const input = parseRunInput(request.customInput)
  const args = javaArgs(input, fixture.entrypoint)
  const declarations = args.map((arg, argIndex) => {
    if (arg.type === 'Harness.ListNode') return `Harness.ListNode arg${argIndex} = buildList(${javaLiteral(input.values || [])});`
    if (arg.type === 'Harness.TreeNode') return `Harness.TreeNode arg${argIndex} = buildTree(${javaLiteral(input.values || [])});`
    if (arg.type === 'int[]') return `int[] arg${argIndex} = ${arg.expression};`
    if (arg.type === 'String') return `String arg${argIndex} = ${arg.expression};`
    return `${arg.type} arg${argIndex} = ${arg.expression};`
  }).join('\n')
  const argNames = args.map((_arg, argIndex) => `arg${argIndex}`).join(', ')
  const deadline = Date.now() + MAX_WALL_TIME_MS
  const directory = await mkdtemp(path.join(tempDirectory, 'dsa-java-run-'))
  const evaluatorName = `DsaRun_${nonceFactory()}`
  let containerId = ''

  try {
    await Promise.all([
      writeFile(path.join(directory, 'Solution.java'), request.source, { encoding: 'utf8', flag: 'wx' }),
      writeFile(path.join(directory, 'Harness.java'), `final class Harness {
  static class ListNode { int val; ListNode next; ListNode(int val){this.val=val;} }
  static class TreeNode { int val; TreeNode left, right; TreeNode(int val){this.val=val;} }
}
`, { encoding: 'utf8', flag: 'wx' }),
      writeFile(path.join(directory, `${evaluatorName}.java`), `import java.lang.reflect.*; import java.util.*;
final class ${evaluatorName} {
  static Harness.ListNode buildList(int[] values) { if(values.length==0)return null; Harness.ListNode head=new Harness.ListNode(values[0]); Harness.ListNode tail=head; for(int i=1;i<values.length;i++){tail.next=new Harness.ListNode(values[i]);tail=tail.next;} return head; }
  static Harness.TreeNode buildTree(int[] values) { if(values.length==0)return null; Harness.TreeNode[] nodes=new Harness.TreeNode[values.length]; for(int i=0;i<values.length;i++) if(values[i]!=-2147483648) nodes[i]=new Harness.TreeNode(values[i]); for(int i=0;i<values.length;i++){if(nodes[i]==null)continue;int l=2*i+1,r=2*i+2;if(l<values.length&&nodes[l]!=null)nodes[i].left=nodes[l];if(r<values.length&&nodes[r]!=null)nodes[i].right=nodes[r];} return nodes[0]; }
  static Object invoke(Object... args) throws Exception {
    Method method=null;
    for(Method candidate:new Solution().getClass().getDeclaredMethods()){if(candidate.getName().equals(${javaLiteral(fixture.methodName)})){method=candidate;break;}}
    if(method==null)throw new NoSuchMethodException(${javaLiteral(fixture.methodName)});
    method.setAccessible(true);
    return method.invoke(new Solution(), args);
  }
  static String normalize(Object value) {
    if(value!=null){ if(value instanceof Harness.ListNode){StringJoiner j=new StringJoiner(", ", "[", "]");Harness.ListNode cur=(Harness.ListNode)value;while(cur!=null){j.add(String.valueOf(cur.val));cur=cur.next;}return j.toString().replace(" ","");} if(value instanceof int[])return Arrays.toString((int[])value).replace(" ",""); if(value instanceof boolean[])return Arrays.toString((boolean[])value).replace(" ",""); if(value instanceof Iterable){StringJoiner j=new StringJoiner(", ", "[", "]");for(Object v:(Iterable<?>)value){j.add(String.valueOf(v));}return j.toString().replace(" ","");} return String.valueOf(value);}
    return "null";
  }
  public static void main(String[] args) throws Exception {
${declarations}
    System.out.println(normalize(invoke(${argNames})));
  }
}
`, { encoding: 'utf8', flag: 'wx' }),
    ])

    const create = await dockerCommand([
      'create', '--name', `dsa-java-run-${nonceFactory()}`, '--network', 'none',
      '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=64m',
      '--mount', `type=bind,source=${directory},target=/input,readonly`,
      '--memory', `${MAX_MEMORY_MB}m`, '--memory-swap', `${MAX_MEMORY_MB}m`,
      '--cpus', '0.5', '--pids-limit', '64', '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges', '--user', '10001:10001',
      '--workdir', '/tmp', '--env', 'HOME=/tmp', '--env', 'TMPDIR=/tmp',
      '--entrypoint', '/bin/sh', JAVA_IMAGE, '-c', 'while :; do sleep 3600; done',
    ], { timeoutMs: 5000, maxOutputBytes: 4096 })
    if (create.exitCode !== 0 || create.failedToStart || create.timedOut) {
      throw new WorkerUnavailableError('CONTAINER_CREATE_FAILED')
    }
    containerId = create.stdout.trim()
    if (!/^[a-f0-9]{12,64}$/i.test(containerId)) throw new WorkerUnavailableError('CONTAINER_CREATE_FAILED')

    const start = await dockerCommand(['start', containerId], { timeoutMs: 5000, maxOutputBytes: 4096 })
    if (start.exitCode !== 0 || start.failedToStart || start.timedOut) {
      throw new WorkerUnavailableError('CONTAINER_START_FAILED')
    }
    const compile = await dockerCommand([
      'exec', containerId, 'javac', '-proc:none', '-d', '/tmp',
      '/input/Harness.java', '/input/Solution.java', `/input/${evaluatorName}.java`,
    ], { timeoutMs: availableTime(deadline), maxOutputBytes: MAX_OUTPUT_BYTES })
    if (compile.timedOut) return { status: 'timeout' }
    if (compile.outputLimit) return { status: 'compile_error', diagnostics: [{ code: 'SYNTAX_ERROR', line: null }] }
    if (compile.failedToStart || compile.exitCode === null) throw new WorkerUnavailableError('COMPILER_START_FAILED')
    if (compile.exitCode !== 0) return { status: 'compile_error', diagnostics: safeCompileDiagnostic(`${compile.stdout}\n${compile.stderr}`) }

    const execution = await dockerCommand([
      'exec', containerId, 'java', '-Xms16m', '-Xmx96m', '-XX:ActiveProcessorCount=1',
      '-cp', '/tmp', evaluatorName,
    ], { timeoutMs: availableTime(deadline), maxOutputBytes: MAX_OUTPUT_BYTES })
    if (execution.timedOut) return { status: 'timeout' }
    if (execution.outputLimit) {
      return { status: 'runtime_error', message: 'Output limit exceeded.' }
    }
    if (execution.failedToStart || execution.exitCode !== 0) return { status: 'runtime_error' }
    return { status: 'completed', output: execution.stdout.trim(), executionTimeMs: Math.max(1, MAX_WALL_TIME_MS - availableTime(deadline)) }
  } finally {
    if (containerId) await dockerCommand(['rm', '--force', containerId], { timeoutMs: 3000, maxOutputBytes: 4096 })
    await rm(directory, { recursive: true, force: true })
  }
}

export async function executeLanguageRequest(request, {
  dockerCommand = runDockerCommand,
  tempDirectory = os.tmpdir(),
} = {}) {
  if (!request || typeof request !== 'object') throw new WorkerInputError('Request body must be a JSON object.')
  if (!['c', 'cpp', 'python'].includes(request.language)) {
    throw new WorkerInputError('The requested language is not supported by this execution worker.')
  }
  if (typeof request.source !== 'string' || !request.source.trim() || Buffer.byteLength(request.source, 'utf8') > MAX_SOURCE_BYTES) {
    throw new WorkerInputError('Source must contain 1 to 24000 UTF-8 bytes.')
  }
  const customInputValue = typeof request.customInput === 'string' ? request.customInput : ''
  let customInput = customInputValue
  if (customInputValue.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(customInputValue)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new WorkerInputError('Custom input JSON must be an object.')
      }
      customInput = languageStdin(parsed)
    } catch (error) {
      if (error instanceof WorkerInputError) throw error
      throw new WorkerInputError('Custom input must be valid JSON or plain stdin text.')
    }
  }
  if (Buffer.byteLength(customInput, 'utf8') > 4096) throw new WorkerInputError('Custom input is too large.')

  const directory = await mkdtemp(path.join(tempDirectory, 'dsa-language-run-'))
  const filename = request.language === 'c' ? 'main.c' : request.language === 'cpp' ? 'main.cpp' : 'main.py'
  try {
    await Promise.all([
      writeFile(path.join(directory, filename), request.source, { encoding: 'utf8', flag: 'wx' }),
      writeFile(path.join(directory, 'input.txt'), customInput, { encoding: 'utf8', flag: 'wx' }),
    ])
    const baseArgs = [
      '--rm', '--network', 'none', '--read-only',
      '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=64m',
      '--tmpfs', '/exec:rw,exec,nosuid,nodev,size=64m',
      '--mount', `type=bind,source=${directory},target=/input,readonly`,
      '--memory', `${MAX_MEMORY_MB}m`, '--memory-swap', `${MAX_MEMORY_MB}m`,
      '--cpus', '0.5', '--pids-limit', '64', '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges', '--user', '10001:10001',
    ]
    let image
    let command
    if (request.language === 'c') {
      image = 'gcc:14.2.0'
      command = ['gcc', '-O2', '-std=c11', '/input/main.c', '-o', '/exec/main', '&&', 'cat', '/input/input.txt', '|', '/exec/main']
    } else if (request.language === 'cpp') {
      image = 'gcc:14.2.0'
      command = ['g++', '-O2', '-std=c++20', '/input/main.cpp', '-o', '/exec/main', '&&', 'cat', '/input/input.txt', '|', '/exec/main']
    } else {
      image = 'python:3.12-slim'
      command = ['python', '/input/main.py']
    }
    const args = request.language === 'python'
      ? ['run', ...baseArgs, '--workdir', '/tmp', '--env', 'PYTHONDONTWRITEBYTECODE=1', '--entrypoint', '/bin/sh', image, '-c', 'python /input/main.py < /input/input.txt']
      : ['run', ...baseArgs, '--workdir', '/tmp', '--entrypoint', '/bin/sh', image, '-c', command.join(' ')]
    const result = await dockerCommand(args, { timeoutMs: MAX_WALL_TIME_MS, maxOutputBytes: MAX_OUTPUT_BYTES })
    if (result.timedOut) return { status: 'time_limit_exceeded', passed: false, output: '', diagnostics: [] }
    if (result.outputLimit) return { status: 'runtime_error', passed: false, output: '', diagnostics: [], message: 'Output limit exceeded.' }
    if (result.failedToStart || result.exitCode === null) throw new WorkerUnavailableError('LANGUAGE_RUNTIME_START_FAILED')
    if (request.language !== 'python' && result.stderr && /error:/i.test(result.stderr)) {
      return { status: 'compile_error', passed: false, output: '', diagnostics: [{ code: 'SYNTAX_ERROR', line: null, message: 'A compile error was found in the source.' }] }
    }
    if (result.exitCode !== 0) return { status: 'runtime_error', passed: false, output: result.stdout.trim(), diagnostics: [] }
    return {
      status: 'passed',
      passed: true,
      passedTests: 1,
      totalTests: 1,
      executionTimeMs: 0,
      results: [],
      output: result.stdout.slice(0, 16000),
      diagnostics: [],
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

function languageStdin(input) {
  if (!input || typeof input !== 'object') return ''
  const entries = Object.entries(input)
  const lines = []
  for (const [, value] of entries) {
    if (Array.isArray(value)) {
      lines.push(String(value.length))
      lines.push(value.map((item) => item === null ? '-2147483648' : String(item)).join(' '))
    } else if (value === null) {
      lines.push('0')
    } else {
      lines.push(String(value))
    }
  }
  return `${lines.join('\n')}\n`
}

function normalizeExecutionOutput(output) {
  return output.trim().replace(/\s+/g, '').replace(/True/g, 'true').replace(/False/g, 'false')
}

export async function evaluateLanguageRequest(request, {
  dockerCommand = runDockerCommand,
  tempDirectory = os.tmpdir(),
} = {}) {
  if (!request || !['c', 'cpp', 'python'].includes(request.language)) {
    throw new WorkerInputError('Only C, C++, and Python submit evaluation is supported.')
  }
  if (typeof request.source !== 'string' || !request.source.trim() || Buffer.byteLength(request.source, 'utf8') > MAX_SOURCE_BYTES) {
    throw new WorkerInputError('Source must contain 1 to 24000 UTF-8 bytes.')
  }
  if (!Array.isArray(request.testCases) || request.testCases.length < 1 || request.testCases.length > MAX_CASES) {
    throw new WorkerInputError('The evaluation case list is invalid.')
  }

  const startedAt = Date.now()
  const directory = await mkdtemp(path.join(tempDirectory, 'dsa-language-eval-'))
  const filename = request.language === 'c' ? 'main.c' : request.language === 'cpp' ? 'main.cpp' : 'main.py'
  try {
    await writeFile(path.join(directory, filename), request.source, { encoding: 'utf8', flag: 'wx' })
    const results = []
    for (let index = 0; index < request.testCases.length; index++) {
      const caseDeadline = Date.now() + MAX_WALL_TIME_MS

      const testCase = request.testCases[index]
      const stdin = languageStdin(testCase.input)
      const inputPath = path.join(directory, `input-${index}.txt`)
      await writeFile(inputPath, stdin, { encoding: 'utf8', flag: 'wx' })
      let args
      if (request.language === 'python') {
        args = ['run', '--rm', '--network', 'none', '--read-only',
          '--memory', '256m', '--memory-swap', '256m', '--cpus', '0.5', '--pids-limit', '64',
          '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '10001:10001',
          '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=64m',
          '--tmpfs', '/exec:rw,exec,nosuid,nodev,size=64m',
          '--mount', `type=bind,source=${directory},target=/input,readonly`,
          '--entrypoint', '/bin/sh', 'python:3.12-slim', '-c',
          `python /input/${filename} < /input/input-${index}.txt`,
        ]
      } else {
        const compiler = request.language === 'c' ? 'gcc' : 'g++'
        const standard = request.language === 'c' ? 'c11' : 'c++20'
        args = ['run', '--rm', '--network', 'none', '--read-only',
          '--memory', '256m', '--memory-swap', '256m', '--cpus', '0.5', '--pids-limit', '64',
          '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '10001:10001',
          '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=64m',
          '--tmpfs', '/exec:rw,exec,nosuid,nodev,size=64m',
          '--mount', `type=bind,source=${directory},target=/input,readonly`,
          '--entrypoint', '/bin/sh', 'gcc:14.2.0', '-c',
          `${compiler} -O2 -std=${standard} /input/${filename} -o /exec/main && /exec/main < /input/input-${index}.txt`,
        ]
      }
      const execution = await dockerCommand(args, {
        timeoutMs: Math.max(1, caseDeadline - Date.now()),
        maxOutputBytes: MAX_OUTPUT_BYTES,
      })
      if (execution.timedOut) return { status: 'timeout' }
      if (execution.outputLimit) return { status: 'runtime_error' }
      if (execution.failedToStart || execution.exitCode === null) throw new WorkerUnavailableError('LANGUAGE_WORKER_START_FAILED')
      if (execution.exitCode !== 0) {
        const compileFailure = request.language === 'python'
          ? /SyntaxError|IndentationError/i.test(execution.stderr || '')
          : /error:/i.test(execution.stderr || '')
        if (compileFailure) {
          return {
            status: 'compile_error',
            diagnostics: [{ code: 'SYNTAX_ERROR', line: null }],
          }
        }
        return { status: 'runtime_error' }
      }
      const actual = normalizeExecutionOutput(execution.stdout)
      const expected = normalizeExecutionOutput(String(testCase.expected))
      results.push({ passed: actual === expected })
    }
    return {
      status: 'completed',
      results,
      executionTimeMs: Math.max(0, Date.now() - startedAt),
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

function authorized(request, token) {
  const supplied = request.get('authorization') || ''
  const expected = `Bearer ${token}`
  const suppliedBuffer = Buffer.from(supplied)
  const expectedBuffer = Buffer.from(expected)
  return suppliedBuffer.length === expectedBuffer.length && timingSafeEqual(suppliedBuffer, expectedBuffer)
}

export function createJavaWorkerApp({
  token,
  dockerCommand = runDockerCommand,
  evaluate = evaluateJavaRequest,
  run = runJavaRequest,
  execute = executeLanguageRequest,
  evaluateLanguage = evaluateLanguageRequest,
} = {}) {
  if (typeof token !== 'string' || token.length < 32) {
    throw new Error('JAVA_SANDBOX_TOKEN must contain at least 32 characters to start the Java worker.')
  }

  const app = express()
  app.use(express.json({ limit: '32kb' }))
  app.get('/health', async (_request, response) => {
    const result = await dockerCommand(['info', '--format', '{{.ServerVersion}}'], {
      timeoutMs: 1500,
      maxOutputBytes: 1024,
    })
    const available = result.exitCode === 0 && !result.failedToStart && !result.timedOut
    return response.status(available ? 200 : 503).json({
      available,
      reason: available ? null : 'docker_daemon_unavailable',
    })
  })
  app.use((request, response, next) => {
    if (!request.get('authorization')) {
      return response.status(401).json({ success: false, error: 'Worker bearer token is required.' })
    }
    if (!authorized(request, token)) {
      return response.status(401).json({ success: false, error: 'Worker authentication failed.' })
    }
    next()
  })

  app.post('/evaluate', async (request, response) => {
    try {
      const result = request.body?.language && request.body.language !== 'java'
        ? await evaluateLanguage(request.body)
        : await evaluate(request.body)
      return response.json(result)
    } catch (error) {
      if (error instanceof WorkerInputError) {
        return response.status(400).json({ success: false, error: error.message })
      }
      return response.status(503).json({
        success: false,
        error: 'Java execution is unavailable. Start Docker Desktop and verify that its daemon is running.',
      })
    }
  })

  app.post('/run', async (request, response) => {
    try {
      const result = await run(request.body)
      return response.json(result)
    } catch (error) {
      if (error instanceof WorkerInputError) {
        return response.status(400).json({ success: false, error: error.message })
      }
      return response.status(503).json({
        success: false,
        error: 'Java execution is unavailable. Start Docker Desktop and verify that its daemon is running.',
      })
    }
  })

  app.post('/execute', async (request, response) => {
    try {
      const result = await execute(request.body)
      return response.json(result)
    } catch (error) {
      if (error instanceof WorkerInputError) {
        return response.status(400).json({ success: false, error: error.message })
      }
      return response.status(503).json({
        success: false,
        error: 'Language execution is unavailable. Start Docker Desktop and verify that its daemon is running.',
      })
    }
  })

  app.use((error, _request, response, _next) => {
    if (error?.type === 'entity.too.large') {
      return response.status(413).json({ success: false, error: 'Evaluation request exceeds the 32 KB limit.' })
    }
    return response.status(400).json({ success: false, error: 'Evaluation request must be valid JSON.' })
  })

  return app
}
