// The logic of the 账号 tab that needs no page: what the OAuth card shows for a flow, which toast an answer
// earns, the words of the test and of the ADC line (static/app.js renderFlow and the handlers around it).
import type { AdcInfo, CredentialsTest, OauthFlow } from '../../api/types';

/** What the OAuth card shows: the output box (null: hidden), the step with the link and the code field, the link. */
export interface OauthView {
  output: string | null;
  step: boolean;
  url: string;
}

export const NO_FLOW: OauthView = { output: null, step: false, url: '' };

/** The box's text: an empty output says so (showOutput of the old app.js). */
export const outputText = (text: string | undefined): string => text || '(无输出)';

/**
 * The card after a flow (renderFlow): none hides the box and the step; a flow with output replaces the box's
 * text (without, it keeps what is there); the step shows while there is a link and `colab` waits for the code.
 * The link stays when a later flow has none.
 */
export function showFlow(prev: OauthView, flow: OauthFlow | null): OauthView {
  if (!flow) return { ...prev, output: null, step: false };
  return {
    output: flow.output ? outputText(flow.output) : prev.output,
    step: !!flow.url && !flow.done && !flow.code_submitted,
    url: flow.url ? flow.url : prev.url,
  };
}

/** The flow GET .../oauth tells of: one that is done is no longer shown. */
export const openFlow = (flow: OauthFlow | null): OauthFlow | null => (flow && !flow.done ? flow : null);

export interface Outcome {
  text: string;
  type: 'info' | 'error' | 'success';
}

/** 获取授权链接 answered: the toast, and whether the code field is emptied and takes the focus. */
export function startOutcome(flow: OauthFlow): Outcome & { focusCode: boolean } {
  if (flow.done && flow.success) return { text: '已经登录过了，凭证可用', type: 'success', focusCode: false };
  if (flow.url) return { text: '请打开授权页面完成登录', type: 'info', focusCode: true };
  if (flow.done) return { text: 'colab 命令已退出，请查看输出', type: 'error', focusCode: false };
  return { text: '暂未拿到授权链接，请查看输出', type: 'error', focusCode: false };
}

/** 提交授权码 answered: the toast, and whether the credentials are asked for again (the login worked). */
export function submitOutcome(flow: OauthFlow): Outcome & { reload: boolean } {
  if (flow.success) return { text: '登录成功', type: 'success', reload: true };
  if (flow.done) return { text: '登录失败，请查看输出', type: 'error', reload: false };
  return { text: '仍在等待 colab 完成，请稍后点「测试凭证」确认', type: 'info', reload: false };
}

/** The output of 测试凭证: a verdict line, then what `colab usage` printed. */
export function testText(r: CredentialsTest): string {
  let head = r.ok ? '✅ 凭证可用' : '❌ 凭证不可用';
  if (r.auth_required) head += '（需要登录：请用 OAuth 登录或上传 ADC 文件）';
  return `${head}\n\n${r.output}`;
}

/** The line under the ADC command: what is uploaded. */
export function adcInfoText(adc: AdcInfo | null | undefined): string {
  return adc ? `已上传：${adc.type}${adc.account ? ` · ${adc.account}` : ''}` : '未上传';
}
