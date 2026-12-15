import { useState } from 'react';
import { useBusy } from '../../../lib/busy';
import { cx } from '../../../lib/cx';
import { TOKEN_EMPTY, TOKEN_NAMES, tokenBody, tokenLabel, tokenView, type TokenName } from '../../../lib/tokens';
import { toast, usePanel } from '../../../store/panel';
import { Button, Card, CardTitle, Input, Note } from '../../../ui';
import { clearToken, saveTokens } from './actions';

/** One token: its name, whether it is set, a password field (empty keeps the token) and 清除. */
function TokenField({ name, value, onChange, onCleared }: { name: TokenName; value: string; onChange: (v: string) => void; onCleared: () => void }) {
  const plugins = usePanel((s) => s.plugins);
  const v = tokenView(plugins?.tokens, !!plugins, name);
  const clearBtn = useBusy();
  return (
    <div data-part="pt-token" data-token={name} className="pt-token flex flex-col gap-1.5 flex-[1_1_240px] max-w-[360px] min-w-0">
      <span className="pt-head flex items-center gap-2">
        <label htmlFor={`pt-${name}`} className="m-0 text-[12px] tracking-[.04em] normal-case">{`${tokenLabel(name)} 令牌`}</label>
        <span
          id={`pt-${name}-state`}
          data-part="pt-state"
          data-set={v.set ? 'true' : 'false'}
          className={cx('pt-state px-1.5 text-[11px] leading-[17px] border-2 border-ink whitespace-nowrap', v.set ? 'set bg-mint text-on-accent' : 'bg-card text-ink')}
        >
          {v.state}
        </span>
      </span>
      <span className="pt-row flex items-center gap-2">
        <Input
          id={`pt-${name}`}
          type="password"
          autoComplete="off"
          placeholder={v.placeholder}
          value={value}
          onChange={(e) => { onChange(e.currentTarget.value); }}
          className="flex-1 min-w-0"
        />
        <Button small ghost data-part="pt-clear" hidden={!v.set} disabled={clearBtn.busy} onClick={() => { void clearBtn.run(async () => { if (await clearToken(name)) onCleared(); }); }}>清除</Button>
      </span>
    </div>
  );
}

/** 「下载令牌」: the HuggingFace and Civitai tokens plugins download models with, shared by all plugins. */
export function TokensCard() {
  const [values, setValues] = useState<Record<string, string>>({ huggingface: '', civitai: '' });
  const saveBtn = useBusy();
  const empty = (): void => { setValues({ huggingface: '', civitai: '' }); };
  const save = async (): Promise<void> => {
    const body = tokenBody(values);
    if (!body) throw new Error(TOKEN_EMPTY);
    await saveTokens(body);
    empty();
    toast('令牌已保存', 'success');
  };
  return (
    <Card className="pt-card">
      <CardTitle>下载令牌</CardTitle>
      <Note small>插件从 HuggingFace 或 Civitai 下载模型时用，所有插件共用；只有声明了要用它的插件才拿得到。</Note>
      <div className="pt-tokens flex flex-wrap items-end gap-x-5 gap-y-3.5">
        {TOKEN_NAMES.map((name) => (
          <TokenField key={name} name={name} value={values[name] ?? ''} onChange={(v) => { setValues((s) => ({ ...s, [name]: v })); }} onCleared={empty} />
        ))}
        <Button small id="btn-pt-save" disabled={saveBtn.busy} onClick={() => { void saveBtn.run(save); }}>保存令牌</Button>
      </div>
    </Card>
  );
}
