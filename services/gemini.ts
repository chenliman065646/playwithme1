
import { GoogleGenAI, Type, Modality } from "@google/genai";
import { GameInfo, AgeGroup } from "../types";

const GAME_LIBRARY_PROMPT = `
以下是《陪孩子玩的100种游戏》核心书库名单，请优先从中选择：

1. 注意力：蒙面侠和引路人(3-6岁)、精听细算(5-10岁)、守护宝藏(4-8岁)、答题达人(6-12岁)、寻宝之声(3-7岁)、听的世界(4-9岁)、打盹的狮子(3-6岁)、爸爸说/妈妈说(3-7岁)、故事大王(5-12岁)、靠谱快递员(4-8岁)、排除干扰(6-12岁)。
2. 感受力：我是搬家工人(3-6岁)、调皮小太阳(4-7岁)、大风吹(3-8岁)、歌曲变变变(5-10岁)、手指的记忆(3-6岁)、海草摇呀摇(3-7岁)、旅行探险家(4-9岁)、感受困难(7-12岁)、含羞草(3-6岁)、水的变化(4-8岁)、感受困难(7-12岁)。
3. 观察力：手的不同(3-6岁)、五处更动(5-10岁)、超强记忆(4-9岁)、雕塑家(6-12岁)、调皮的数字(5-10岁)、超级小侦探(4-8岁)、什么不见了(3-7岁)、五颜六色(3-6岁)、声音的世界(4-9岁)、消失的扑克牌(5-11岁)、家人的照片(3-8岁)、颠倒的世界(6-12岁)。
4. 思考判断力：我是谁(5-12岁)、谁是领袖(6-12岁)、来者不善(5-10岁)、什么物件(4-8岁)、移动雕像(5-9岁)、最特别的人(6-12岁)、机器人(4-8岁)、有答必问(6-12岁)、动物研究专家(5-10岁)。
5. 反应力：提线木偶(3-6岁)、Yes,But...(6-12岁)、当你早晨起床时发现(5-10岁)、因为...所以...(4-9岁)、数字拍拍说(3-7岁)、数字指令(5-10岁)、唱反调(4-8岁)、字字接龙(6-12岁)、问题大王(5-11岁)、三字经(4-9岁)、今天去哪里(3-7岁)。
6. 想象力：物件讲故事(4-9岁)、物件传递(3-7岁)、吃不完的美味(3-6岁)、开头结尾(5-12岁)、爱的礼物(4-8岁)、画中故事(5-10岁)、听出故事(3-7岁)、几何图案变变变(6-12岁)、超级球赛(4-9岁)、隐形的乐器(3-6岁)、神奇的围巾(5-11岁)。
7. 表现力：情绪模仿秀(4-9岁)、动物模仿家(3-7岁)、故事小剧场(5-12岁)、表情变变变(4-8岁)、声音模仿秀(5-10岁)、肢体雕塑(6-12岁)、台词接龙(5-11岁)、即兴演讲(7-12岁)、角色扮演(4-9岁)、舞台小明星(6-12岁)、家庭春晚(3-12岁)。
8. 控制力：海星搬家(3-6岁)、木头人(3-7岁)、慢速行走(4-8岁)、安静的游戏(5-10岁)、气球守护者(3-6岁)、定力大挑战(6-12岁)、动作定格(4-9岁)、呼吸游戏(3-7岁)、音量控制(5-10岁)、慢动作模仿(4-8岁)、专注的小画家(6-12岁)。
9. 协作能力：两人三足(4-9岁)、接力传球(3-7岁)、共同创作(5-12岁)、小组解谜(6-12岁)、合作搭塔(4-8岁)、团队表演(5-11岁)、互助寻宝(3-7岁)、合作拼图(4-9岁)、集体创作(6-12岁)、小组游戏(5-10岁)、共同完成任务(3-12岁)。
`;

const GAME_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    name: { type: Type.STRING, description: "游戏名称" },
    description: { type: Type.STRING, description: "极其简短的背景介绍" },
    instructions: { type: Type.STRING, description: "玩法攻略：必须分为'第一步'、'第二步'等。每步限制在20字以内。第一步和第二步之间必须插入两个换行符 '\\n\\n'。描述要极致简化。" },
    ageRange: { type: Type.STRING, description: "建议年龄" },
    abilities: { 
      type: Type.ARRAY, 
      items: { type: Type.STRING },
      description: "培养的核心能力（最多2个）" 
    },
    imagePrompts: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: "2个简单的英文图像提示词"
    }
  },
  required: ["name", "description", "instructions", "ageRange", "abilities", "imagePrompts"],
};

export class GeminiService {
  private ai: GoogleGenAI;

  constructor() {
    this.ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });
  }

  private async retry<T>(fn: () => Promise<T>, retries = 1, delay = 2000): Promise<T> {
    try {
      return await fn();
    } catch (error: any) {
      const errorMsg = error?.message || '';
      if (errorMsg.includes('429') || errorMsg.includes('RESOURCE_EXHAUSTED')) {
        // 如果触发配额限制，不再盲目重试，抛出特定错误让UI提示用户
        throw new Error('QUOTA_EXHAUSTED');
      }
      if (retries <= 0) throw error;
      await new Promise(resolve => setTimeout(resolve, delay));
      return this.retry(fn, retries - 1, delay * 2);
    }
  }

  async getRandomGame(ageGroup: AgeGroup): Promise<GameInfo> {
    const randomSeed = Math.random().toString(36).substring(7);
    
    return this.retry(async () => {
      const response = await this.ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: `你是一个亲子教育专家。
        任务：从书库名单挑选一个适合 ${ageGroup} 岁儿童的游戏。
        
        知识库：
        ${GAME_LIBRARY_PROMPT}

        要求：
        1. 玩法攻略必须极其简练，每步不超过20字。
        2. 第一步和第二步之间必须空一行（用\\n\\n分隔）。
        3. 当前种子: ${randomSeed}。`,
        config: {
          responseMimeType: "application/json",
          responseSchema: GAME_SCHEMA
        }
      });

      return JSON.parse(response.text.trim()) as GameInfo;
    });
  }

  async searchGame(query: string, ageGroup: AgeGroup): Promise<GameInfo> {
    return this.retry(async () => {
      const response = await this.ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: `搜索关键词为 "${query}" 的游戏。优先匹配年龄段: ${ageGroup}。
        
        知识库：
        ${GAME_LIBRARY_PROMPT}

        要求：
        1. 玩法攻略步骤要短，第一步和第二步间必须空一行。`,
        config: {
          responseMimeType: "application/json",
          responseSchema: GAME_SCHEMA
        }
      });

      return JSON.parse(response.text.trim()) as GameInfo;
    });
  }

  async generateGameImage(prompt: string): Promise<string> {
    // 图像生成通常消耗配额较多，这里直接调用，错误由外层捕获
    const response = await this.ai.models.generateContent({
      model: 'gemini-2.5-flash-image',
      contents: {
        parts: [{ text: `A simple children's book style illustration: ${prompt}` }]
      },
      config: {
        imageConfig: { aspectRatio: "1:1" }
      }
    });

    for (const part of response.candidates?.[0]?.content?.parts || []) {
      if (part.inlineData) {
        return `data:image/png;base64,${part.inlineData.data}`;
      }
    }
    throw new Error("No image part");
  }

  async generateTTS(text: string): Promise<Uint8Array> {
    const response = await this.ai.models.generateContent({
      model: "gemini-2.5-flash-preview-tts",
      contents: [{ parts: [{ text: `朗读：${text}` }] }],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Kore' },
          },
        },
      },
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) throw new Error("No audio");
    
    const binaryString = atob(base64Audio);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes;
  }
}

export const geminiService = new GeminiService();
