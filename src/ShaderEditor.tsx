import { useState, useEffect } from 'preact/hooks';
import { SHADER_PRESETS, type ShaderParams } from './ShaderCanvas';

interface Props {
  params: ShaderParams;
  compileErr: string | null;
  onChange: (patch: Partial<ShaderParams>) => void;
}

export function ShaderEditor({ params, compileErr, onChange }: Props) {
  const activeSource = params.customFrag ?? SHADER_PRESETS[params.preset];
  const [code, setCode] = useState(activeSource);

  useEffect(() => {
    setCode(params.customFrag ?? SHADER_PRESETS[params.preset]);
  }, [params.preset, params.customFrag]);

  const slider = (label: string, key: 'glitch' | 'warp' | 'scanlines' | 'speed' | 'hue') => (
    <label className="shader-slider">
      <span>{label}</span>
      <input
        type="range"
        min="0"
        max="1"
        step="0.02"
        value={params[key]}
        onInput={(e) =>
          onChange({ [key]: parseFloat((e.target as HTMLInputElement).value) })
        }
      />
      <span className="shader-val">{params[key].toFixed(2)}</span>
    </label>
  );

  return (
    <div className="shader-editor">
      <div className="shader-presets">
        {(['seattle', 'bios', 'rv64', 'acid', 'crt', 'calm'] as const).map((p) => (
          <button
            key={p}
            type="button"
            className={`chip-btn ${params.preset === p && !params.customFrag ? 'chip-primary' : ''}`}
            onClick={() => onChange({ preset: p, customFrag: null, calm: p === 'calm' })}
          >
            {p}
          </button>
        ))}
      </div>

      <div className="shader-sliders">
        {slider('glitch', 'glitch')}
        {slider('warp', 'warp')}
        {slider('scanlines', 'scanlines')}
        {slider('speed', 'speed')}
        {slider('hue', 'hue')}
      </div>

      <div className="shader-code-head">
        <span>fragment shader (GLSL ES 3.00)</span>
        <span className={compileErr ? 'shader-err' : 'shader-ok'}>
          {compileErr ? 'compile error' : 'live 60fps'}
        </span>
      </div>
      <textarea
        className="shader-textarea"
        spellcheck={false}
        aria-label="GLSL Fragment Shader Source"
        value={code}
        onInput={(e) => {
          const next = (e.target as HTMLTextAreaElement).value;
          setCode(next);
          onChange({ customFrag: next, calm: false });
        }}
      />
      {compileErr && <pre className="shader-err-log">{compileErr}</pre>}
    </div>
  );
}
