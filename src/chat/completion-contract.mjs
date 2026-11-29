// Verification budgets are independent of the current chat's model and thinking choice.
export function verificationTokenBudget(value, attempt = 1) {
  const configured = Number(value);
  const base = Number.isInteger(configured) && configured >= 1024 && configured <= 32768 ? configured : 8192;
  return Math.min(32768, base * (attempt > 1 ? 2 : 1));
}

export function completionContent(result) {
  const choice = result?.choices?.[0];
  if (choice?.finish_reason === 'length' || choice?.finish_reason === 'max_tokens') {
    throw Object.assign(new Error('Model output was truncated. / 模型输出被截断。'), { reason: 'output_truncated' });
  }
  if (choice?.message?.refusal || choice?.finish_reason === 'content_filter') {
    throw Object.assign(new Error('Model declined this request. / 模型拒绝了本次请求。'), { reason: 'model_refusal', retryable: false });
  }
  const content = choice?.message?.content;
  const text = typeof content === 'string' ? content : Array.isArray(content)
    ? content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('') : '';
  if (!text.trim()) throw Object.assign(new Error('Model returned no usable text. / 模型未返回可用文本。'), { reason: 'empty_response' });
  return text;
}

export function verificationTimeout(value) {
  const timeout = Number(value);
  return Number.isInteger(timeout) && timeout >= 1000 && timeout <= 180000 ? timeout : 90000;
}
