import { generate } from './api.js';

const extensions = new Map([
  ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'], ['image/gif', 'gif'],
]);
const string = { type: 'string' };
const integer = { type: 'integer' };
const objectSchema = (properties, required = []) => ({
  type: 'object', additionalProperties: false, properties, required,
});
const imageSchema = objectSchema({
  attachmentId: string,
  mediaType: { type: 'string', enum: [...extensions.keys()] },
  bytes: integer,
  width: integer,
  height: integer,
  name: string,
  originalDimensions: objectSchema({ width: integer, height: integer }, ['width', 'height']),
}, ['attachmentId', 'mediaType', 'bytes', 'width', 'height']);

function modelSelection(config) {
  const models = [...new Set((config.models ?? []).filter(id => typeof id === 'string' && id.trim()))];
  // Never infer a default from the list order, even with only one checked model.
  return { models, model: models.includes(config.model) ? config.model : null };
}

export function register(ctx, getConfig, getSelection = getConfig) {
  ctx.tools.register({
    name: 'image_models',
    description: 'List only the image models currently checked in Image Desk and identify the default. Use this to discover exact model IDs for image_create. Reads local settings only.',
    parameters: objectSchema({}),
    output: {
      schema: objectSchema({ models: { type: 'array', items: string }, model: { oneOf: [string, { type: 'null' }] } }, ['models', 'model']),
      render(_args, { models, model }) {
        if (!models.length) return [{ type: 'text', text: 'No image models are checked. Select image models in Image Desk settings.' }];
        return [{ type: 'text', text: `Checked image models: ${JSON.stringify(models)}\nDefault: ${model === null ? 'not set' : JSON.stringify(model)}` }];
      },
    },
    isConcurrencySafe: () => true,
    async execute() {
      return modelSelection(await getSelection());
    },
  });

  ctx.tools.register({
    name: 'image_create',
    description: 'Generate one image and return it as a DSH attachment. Unchecked models are rejected locally. If generation fails, report the failure rather than retrying or switching models or providers on your own.',
    parameters: objectSchema({
      prompt: { ...string, description: 'Detailed description of the image to generate.' },
      model: { ...string, description: 'Exact checked model ID from image_models. Omit only to use the configured default.' },
      size: { ...string, description: 'Optional image size supported by the selected model, e.g. 1024x1024.' },
      quality: { ...string, description: 'Optional image quality supported by the selected model.' },
    }, ['prompt']),
    output: {
      schema: objectSchema({ model: string, image: imageSchema }, ['model', 'image']),
      render(_args, { model, image }) {
        return [{ type: 'text', text: `Generated one image with ${JSON.stringify(model)}.` }, { type: 'image', attachment: image }];
      },
    },
    timeoutMs: 200_000,
    isConcurrencySafe: () => true,
    async execute({ prompt, model: choice, size, quality }, { signal }) {
      if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('请输入非空的图片描述。');
      signal.throwIfAborted();
      const config = await getConfig();
      const { models, model: defaultModel } = modelSelection(config);
      const model = choice === undefined ? defaultModel : choice;
      if (choice !== undefined && !models.includes(choice)) {
        throw new Error('指定的图片模型未勾选。请调用 image_models 查看可用模型。');
      }
      if (model === null) throw new Error('尚未设置已勾选的默认图片模型。请在 Image Desk 中设置默认模型，或从 image_models 的结果中明确指定。');
      const { baseURL, apiKey } = config;
      if (!baseURL || !apiKey) throw new Error('请先在 Image Desk 中设置接口地址和 API Key。');
      signal.throwIfAborted();
      const { bytes, mimeType } = await generate({ baseURL, apiKey, model, prompt, size, quality, signal });
      const ext = extensions.get(mimeType);
      if (!ext) throw new Error('生成结果不是 DSH 支持的图片格式。');
      signal.throwIfAborted();
      const image = await ctx.attachments.saveImage({ data: bytes, mediaType: mimeType, name: `image-desk.${ext}` });
      signal.throwIfAborted();
      return { model, image };
    },
  });
}
