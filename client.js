window.__ModuleLoader__.load({
  id: '@pengggxp/dsh-image-desk',
  factory(require) {
    const {createElement: h, useEffect, useState, useRef} = require('react');
    const css = `
      .image-desk {display:grid;gap:16px;min-width:0;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.55;accent-color:var(--dsw-alias-brand-primary)}
      .image-desk * {box-sizing:border-box;min-width:0}
      .image-desk fieldset {margin:0;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:16px;display:grid;gap:12px}
      .image-desk label {display:grid;gap:5px}
      .image-desk .line {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
      .image-desk .hint {color:var(--dsw-alias-label-secondary);font-size:13px;overflow-wrap:anywhere}
      .image-desk :is(input:not([type=checkbox]),button,select) {color:inherit;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);font:inherit;border-radius:8px;padding:5px 10px;width:100%;min-height:34px}
      .image-desk button {width:auto;cursor:pointer;padding-inline:14px}
      .image-desk button.primary {background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);border-color:transparent}
      .image-desk button:disabled {opacity:.45;cursor:default}
      .image-desk button:hover:enabled {opacity:.8}
      .image-desk :focus-visible {outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
      .image-desk .models {max-height:230px;overflow:auto;overscroll-behavior:contain}
      .image-desk label.row {display:flex;gap:10px;align-items:center;padding:8px;border-radius:6px;cursor:pointer;overflow-wrap:anywhere}
      .image-desk label.row:hover {background:var(--dsw-alias-bg-layer-2)}
      .image-desk input[type=checkbox] {width:16px;height:16px;flex:none;margin:0}
      .image-desk progress {width:100%;height:5px}
      .image-desk [role=alert] {color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}
      .image-desk [role=status] {color:var(--dsw-alias-state-success-primary)}
    `;
    return {
      inject: ['slots','locale','connection'],
      apply(ctx) {
        const zh = () => ctx.locale.getLocale().active.startsWith('zh');
        const title = () => zh() ? '生图模型' : 'Image models';
        async function call(action, input) {
          const result = await ctx.connection.rpc.call('/image-desk',action,input);
          if (!result.ok) throw result.error;
          return result.value;
        }
        function Settings() {
          const t = (cn,en) => zh() ? cn : en;
          const [saved, setSaved] = useState(null);
          const [url, setUrl] = useState('');
          const [key, setKey] = useState('');
          const [remote, setRemote] = useState(null);
          const [models, setModels] = useState([]);
          const [model, setModel] = useState('');
          const [query, setQuery] = useState('');
          const [busy, setBusy] = useState('get');
          const [error, setError] = useState('');
          const [success, setSuccess] = useState(false);
          const serial = useRef(0);
          const baseURL = url.trim();
          const reuse = saved?.hasKey && saved.baseURL === baseURL;
          const ready = baseURL && (key.trim() || reuse);
          const clear = () => { setError(''); setSuccess(false); };
          function restore(data) {
            setSaved(data); setUrl(data.baseURL); setKey('');
            setRemote(data.available?.length ? data.available : data.models.length ? data.models : null);
            setModels(data.models); setModel(data.models.includes(data.model) ? data.model : '');
            setQuery(''); clear();
          }
          async function run(action) {
            const id = ++serial.current;
            setBusy(action); clear();
            const input = action === 'get' ? {} : {baseURL};
            if (key.trim() && action !== 'get') input.apiKey = key.trim();
            if (action === 'save') Object.assign(input, {models,model,available:remote});
            try {
              const data = await call(action,input);
              if (serial.current !== id) return;
              if (action === 'list') {
                const fresh = new Set(data.models);
                const kept = models.filter(m => fresh.has(m));
                setRemote([...fresh]); setQuery(''); setModels(kept);
                setModel(kept.includes(model) ? model : '');
              }
              else { restore(data); setSuccess(action === 'save'); }
            } catch (e) {
              if (serial.current === id) {
                const text = e?.message || t('操作失败，请重试。','Request failed. Try again.');
                const context = action === 'get' ? t('读取设置失败：','Could not load settings: ') : action === 'save' ? t('保存失败：','Could not save: ') : '';
                setError(context + (input.apiKey ? text.split(input.apiKey).join('••••') : text));
              }
            } finally { if (serial.current === id) setBusy(''); }
          }
          useEffect(() => { run('get'); return () => { serial.current++; }; }, []);
          function toggle(name) {
            const next = models.includes(name) ? models.filter(m => m !== name) : [...models,name];
            setModels(next); setModel(next.includes(model) ? model : ''); clear();
          }
          const catalog = remote || [];
          const names = catalog.filter(m => m.toLowerCase().includes(query.trim().toLowerCase()));
          const hint = text => h('span',{className:'hint'},text);
          const button = (text,action,disabled,primary) => h('button',{type:'button',disabled:!!busy || disabled,onClick:action,className:primary?'primary':''},text);
          const status = busy === 'get' ? t('读取设置中…','Loading…') : busy === 'list' ? t('拉取模型中…','Fetching models…') : t('保存中…','Saving…');
          return h('div',{className:'image-desk','aria-busy':!!busy},h('style',null,css),
            saved && h('fieldset',{disabled:!!busy},
              h('legend',null,h('strong',null,t('OpenAI 兼容接口','OpenAI-compatible API'))),
              h('label',null,t('接口地址（Base URL）','Base URL'),h('input',{name:'image-desk-url',autoComplete:'off',value:url,type:'url',spellCheck:false,placeholder:'https://api.openai.com/v1',onChange:e=>{
                setUrl(e.target.value); setKey(''); setRemote(null); setModels([]); setModel(''); setQuery(''); clear();
              }})),
              h('label',null,'API Key',h('input',{name:'image-desk-key',type:'password',value:key,autoComplete:'new-password',spellCheck:false,placeholder:reuse?t('已保存，留空则不更换','Saved; leave blank to keep'):t('输入此地址的密钥','Enter a key for this URL'),onChange:e=>{
                setKey(e.target.value); setRemote(null); setModels([]); setModel(''); setQuery(''); clear();
              }})),
              h('div',{className:'line'},hint(t('仅使用可信的公网 HTTPS 地址。','Only use a trusted public HTTPS endpoint.')),button(t('拉取模型','Fetch models'),()=>run('list'),!ready))),
            busy && h('div',{role:'status'},status,h('progress',{'aria-label':status})),
            error && h('div',{role:'alert'},error),
            !saved && !busy && button(t('重试','Retry'),()=>run('get')),
            saved && h('fieldset',{disabled:!!busy},
              h('legend',null,h('strong',null,title())),
              hint(t(`已勾选 ${models.length} 个 · 保存后生效`,`Selected: ${models.length} · Save to apply`)),
              hint(remote === null ? t('拉取列表后，仅勾选支持生图的模型。','Fetch the list and select only image generation models.') : !remote.length ? t('没有返回模型。请检查密钥权限，或恢复已保存设置。','No models returned. Check key permissions or reset.') : t(`目录共 ${remote.length} 个型号。仅勾选支持 /images/generations 的模型。`,`Catalog: ${remote.length}. Select models supporting /images/generations.`)),
              !!catalog.length && h('input',{type:'search',name:'image-desk-search',autoComplete:'off',placeholder:t('搜索模型 ID','Search model IDs'),'aria-label':t('搜索模型','Search models'),value:query,onChange:e=>setQuery(e.target.value)}),
              !!names.length ? h('div',{className:'models'},names.map(name=>h('label',{key:name,className:'row'},h('input',{type:'checkbox',checked:models.includes(name),onChange:()=>toggle(name)}),h('span',null,name)))) : query && hint(t('没有匹配的模型。','No matches.')),
              h('label',null,t('默认生图模型','Default image model'),h('select',{value:model,disabled:!models.length,onChange:e=>{setModel(e.target.value);clear();}},
                h('option',{value:'',disabled:true},models.length ? t('请选择默认模型','Choose a default') : t('请先勾选模型','Select a model first')),
                models.map(name=>h('option',{key:name,value:name},name))))),
            saved && h('div',{className:'line'},success ? h('span',{role:'status'},t(`已保存 ${models.length} 个模型，默认 ${model}。`,`Saved ${models.length} models. Default: ${model}.`)) : button(t('恢复已保存设置','Reset'),()=>restore(saved)),button(t('保存设置','Save settings'),()=>run('save'),!ready || !models.includes(model),true)),
            saved && hint(t('在对话里说「列出我的生图模型」即可查看已保存的名单。查询不生图，实际生成可能计费。','Ask in chat to list your saved image models. Listing does not generate images. Generation may incur charges.')));
        }
        ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'image-desk',order:12,label:title},Settings));
      },
    };
  },
});
