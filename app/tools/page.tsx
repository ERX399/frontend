import { Link } from 'react-router';
import { Icon } from '@/components/ui/icon';

interface Tool {
  label: string;
  icon: string;
  href: string;
  category: string;
  desc: string;
}

const TOOLS: Tool[] = [
  {
    label: '图片裁切',
    icon: 'lucide:crop',
    href: '/image-cropper',
    category: '图片工具',
    desc: '按比例裁切图片，支持自由框选、旋转与圆形头像导出',
  },
  {
    label: '图片压缩',
    icon: 'lucide:minimize-2',
    href: '/image-compressor',
    category: '图片工具',
    desc: '批量压缩到指定大小，可控制质量、尺寸与输出格式',
  },
  {
    label: '图片格式转换',
    icon: 'lucide:arrow-left-right',
    href: '/convert',
    category: '图片工具',
    desc: 'JPG、PNG、WebP、AVIF 等格式互转，浏览器本地处理不上传',
  },
  {
    label: '图片水印',
    icon: 'lucide:droplet',
    href: '/watermark',
    category: '图片工具',
    desc: '批量为图片添加文字水印，自定义内容、透明度与平铺方式',
  },
  {
    label: '九宫格切图',
    icon: 'lucide:layout-grid',
    href: '/image-grid-split',
    category: '图片工具',
    desc: '把图片切成多宫格，支持自定义行列、间距与 ZIP 打包下载',
  },
  {
    label: '取色配色',
    icon: 'lucide:palette',
    href: '/color-picker',
    category: '图片工具',
    desc: 'HEX、RGB、HSL、OKLCH 互转，图片吸管取色与配色方案生成',
  },
  {
    label: '视频封面制作',
    icon: 'lucide:image',
    href: '/cover',
    category: '图片工具',
    desc: '自定义文字、字体与布局，快速生成 B 站等平台风格的视频封面图',
  },
  {
    label: 'B站封面提取',
    icon: 'lucide:tv',
    href: '/bili-cover',
    category: '图片工具',
    desc: '输入 BV 号或视频链接，下载 B 站视频高清封面原图',
  },
  {
    label: 'GIF 编辑器',
    icon: 'lucide:film',
    href: '/gif-editor',
    category: '影音动图',
    desc: '图片合成 GIF、视频转 GIF，支持裁切缩放与已有 GIF 编辑',
  },
  {
    label: '流光闪卡',
    icon: 'lucide:sparkles',
    href: '/flash-card',
    category: '影音动图',
    desc: '给图片加虹彩流光与星尘特效，导出循环播放的 GIF 动图',
  },
  {
    label: '二维码工具',
    icon: 'lucide:qr-code',
    href: '/qr-code',
    category: '生成工具',
    desc: '网址、Wi-Fi、文本二维码生成，图片二维码识别与解码',
  },
  {
    label: '从夯到拉',
    icon: 'lucide:trophy',
    href: '/tier',
    category: '排名工具',
    desc: '上传图片后拖放排名，生成一张可保存的层级榜单',
  },
  {
    label: '字数统计',
    icon: 'lucide:file-text',
    href: '/word-counter',
    category: '文本工具',
    desc: '中英文字数、标点、段落与阅读、口播时长实时统计',
  },
  {
    label: 'JSON 格式化',
    icon: 'lucide:braces',
    href: '/json-formatter',
    category: '开发工具',
    desc: 'JSON 美化、压缩、键名排序、转义与语法校验',
  },
  {
    label: '随机密码',
    icon: 'lucide:key-round',
    href: '/password-generator',
    category: '开发工具',
    desc: '本地生成高强度随机密码与 UUID，可批量生成',
  },
  {
    label: '时间戳转换',
    icon: 'lucide:clock',
    href: '/timestamp',
    category: '开发工具',
    desc: 'Unix 秒/毫秒与日期互转，实时时钟与批量转换',
  },
];

export default function ToolsPage() {
  return (
    <main className="container mx-auto max-w-6xl px-4 py-8">
      <header className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight">工具集</h1>
        <p className="mt-3 text-base leading-relaxed text-muted-foreground">
          本站内置的在线工具，全部在浏览器本地处理，不上传服务器
        </p>
      </header>

      <div className="tools-grid">
        {TOOLS.map((tool) => (
          <Link
            key={tool.href}
            to={tool.href}
            draggable={false}
            className="group flex h-full flex-col border border-border bg-card p-2.5 transition-colors duration-200 ease-out hover:bg-muted/30"
          >
            <div className="flex items-center gap-1.5">
              <div className="flex size-6 shrink-0 items-center justify-center border border-border bg-muted text-foreground">
                <Icon icon={tool.icon} className="size-3" />
              </div>
              <p className="truncate text-[11px] font-medium text-muted-foreground">{tool.category}</p>
            </div>
            <div className="mt-1.5 flex flex-col gap-0.5">
              <h2 className="text-sm font-medium tracking-tight">{tool.label}</h2>
              <p className="line-clamp-3 text-[11px] leading-tight text-muted-foreground">{tool.desc}</p>
            </div>
          </Link>
        ))}
      </div>
    </main>
  );
}
