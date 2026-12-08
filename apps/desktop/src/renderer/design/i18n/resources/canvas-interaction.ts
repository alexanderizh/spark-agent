export const CANVAS_INTERACTION_RESOURCE = {
  zh: {
    'canvasInteraction.connect.typeMismatch':
      '不能连接：「{{target}}」需要{{expected}}输入，「{{source}}」提供的是{{actual}}',
    'canvasInteraction.connect.cycle': '不能连接：这条线会形成循环依赖',
    'canvasInteraction.type.image': '图片',
    'canvasInteraction.type.video': '视频',
    'canvasInteraction.type.audio': '音频',
    'canvasInteraction.type.text': '文本',
    'canvasInteraction.type.prompt': '提示词',
  },
  en: {
    'canvasInteraction.connect.typeMismatch':
      'Cannot connect: "{{target}}" needs {{expected}} input, but "{{source}}" provides {{actual}}',
    'canvasInteraction.connect.cycle':
      'Cannot connect: this link would create a circular dependency',
    'canvasInteraction.type.image': 'image',
    'canvasInteraction.type.video': 'video',
    'canvasInteraction.type.audio': 'audio',
    'canvasInteraction.type.text': 'text',
    'canvasInteraction.type.prompt': 'prompt',
  },
} as const
