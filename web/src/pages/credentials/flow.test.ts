import { expect, test } from 'vitest';
import { NO_FLOW, adcInfoText, openFlow, outputText, showFlow, startOutcome, submitOutcome, testText } from './flow';

const URL = 'https://accounts.example/o/oauth2/auth?x=1';

test('no flow hides the output and the step, a flow with a link waits for the code', () => {
  const waiting = showFlow(NO_FLOW, { url: URL, output: 'open this' });
  expect(waiting).toEqual({ output: 'open this', step: true, url: URL });
  expect(showFlow(waiting, null)).toEqual({ output: null, step: false, url: URL });
});

test('the step shows only while there is a link, the flow runs and the code is not sent', () => {
  expect(showFlow(NO_FLOW, { output: 'starting' }).step).toBe(false);
  expect(showFlow(NO_FLOW, { url: URL, code_submitted: true }).step).toBe(false);
  expect(showFlow(NO_FLOW, { url: URL, done: true, success: true }).step).toBe(false);
  expect(showFlow(NO_FLOW, { url: URL }).step).toBe(true);
});

test('a flow without output keeps the text in the box, one without a link keeps the link', () => {
  const prev = { output: '正在启动 colab …', step: false, url: URL };
  expect(showFlow(prev, { done: false })).toEqual(prev);
  expect(showFlow(prev, { output: 'more' })).toEqual({ output: 'more', step: false, url: URL });
  // a hidden box stays hidden when the flow says nothing
  expect(showFlow(NO_FLOW, { url: URL }).output).toBeNull();
});

test('an empty output is told as 无输出, and a done flow is not shown again', () => {
  expect(outputText('')).toBe('(无输出)');
  expect(outputText(undefined)).toBe('(无输出)');
  expect(outputText('x')).toBe('x');
  expect(openFlow(null)).toBeNull();
  expect(openFlow({ done: true, success: true })).toBeNull();
  expect(openFlow({ url: URL })).toEqual({ url: URL });
});

test('what starting the login says', () => {
  expect(startOutcome({ done: true, success: true })).toEqual({ text: '已经登录过了，凭证可用', type: 'success', focusCode: false });
  expect(startOutcome({ url: URL })).toEqual({ text: '请打开授权页面完成登录', type: 'info', focusCode: true });
  expect(startOutcome({ done: true })).toEqual({ text: 'colab 命令已退出，请查看输出', type: 'error', focusCode: false });
  expect(startOutcome({})).toEqual({ text: '暂未拿到授权链接，请查看输出', type: 'error', focusCode: false });
});

test('what sending the code says', () => {
  expect(submitOutcome({ done: true, success: true })).toEqual({ text: '登录成功', type: 'success', reload: true });
  expect(submitOutcome({ done: true, success: false })).toEqual({ text: '登录失败，请查看输出', type: 'error', reload: false });
  expect(submitOutcome({ code_submitted: true })).toEqual({ text: '仍在等待 colab 完成，请稍后点「测试凭证」确认', type: 'info', reload: false });
});

test('the output of the credentials test', () => {
  expect(testText({ ok: true, output: 'Compute units: 3' })).toBe('✅ 凭证可用\n\nCompute units: 3');
  expect(testText({ ok: false, auth_required: true, output: 'no login' })).toBe('❌ 凭证不可用（需要登录：请用 OAuth 登录或上传 ADC 文件）\n\nno login');
  expect(testText({ ok: false, output: '' })).toBe('❌ 凭证不可用\n\n');
});

test('the ADC line', () => {
  expect(adcInfoText(null)).toBe('未上传');
  expect(adcInfoText({ type: 'authorized_user' })).toBe('已上传：authorized_user');
  expect(adcInfoText({ type: 'authorized_user', account: 'me@example.test' })).toBe('已上传：authorized_user · me@example.test');
});
