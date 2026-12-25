import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { X, Search } from 'lucide-react'
import { cats, type State, type Row } from '../../packages/domain/model'
// 主站 Home 注入的页面上下文，包含当前用户、路由和通用操作。
export type UI = {
  s: State
  u: Row
  path: string
  // id 通常为路由第二段，view 为第三段。
  id: string
  view: string
  busy: boolean
  go: (url: string) => void
  act: (op: string, data?: Row, url?: string) => Promise<any>
  show: (title: string, content: ReactNode, confirm?: () => void) => void
  toast: (msg: string) => void
}
// Home 持有上下文 Provider，各业务视图通过 useUI 读取。
export const C = createContext<UI>(null!)
/** 读取当前主站的页面上下文。 */
export const useUI = () => useContext(C)
/** 站内链接。to 为目标路径，children 为内容，cls 为样式类，保留修饰键打开新标签页。 */
export function Link({ to, children, cls = 'btn' }: { to: string; children: ReactNode; cls?: string }) {
  const { go } = useUI()
  return (
    <a
      className={cls}
      href={to}
      onClick={(e) => {
        if (!e.metaKey && !e.ctrlKey) {
          e.preventDefault()
          go(to)
        }
      }}
    >
      {children}
    </a>
  )
}
/** 显示弹窗数据 data（标题、正文和可选确认回调），close 用于关闭。 */
export function Dialog({ data, close }: { data: Row; close: () => void }) {
  const d = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const previous = document.activeElement
    const dialog = d.current
    dialog?.showModal()
    return () => {
      dialog?.close()
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])
  return (
    <dialog ref={d} onCancel={close}>
      <div className="stack">
        <div className="between">
          <h2>{data.title}</h2>
          <button type="button" aria-label="关闭" onClick={close}>
            <X size={16} />
          </button>
        </div>
        {data.content}
        {data.confirm && (
          <div className="row">
            <button type="button" onClick={close}>
              取消
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                close()
                data.confirm()
              }}
            >
              确认
            </button>
          </div>
        )}
      </div>
    </dialog>
  )
}
/** 表单字段。label 为标签，data/set 为表单值与更新方法，k 为字段键，options 为选项，type 为控件类型，wide 控制通栏。 */
export function Field({ label, data, set, k, options, type = 'text', wide = false }: any) {
  const props = {
    id: k,
    value: data[k] ?? '',
    onChange: (e: any) => set({ ...data, [k]: e.target.value }),
    required: true,
  }
  return (
    <label htmlFor={k} className={wide ? 'wide field' : 'field'}>
      {label}
      {options ? (
        <select {...props}>
          {(options === true ? cats : options).map((o: string) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : type === 'area' ? (
        <textarea {...props} />
      ) : (
        <input {...props} type={type} step="any" />
      )}
    </label>
  )
}
/** 搜索框。value 为搜索词，set 更新搜索词，placeholder 为输入提示。 */
export function SearchBox({ value, set, placeholder = '搜索名称、能力或标签' }: any) {
  return (
    <form
      className="search"
      style={{ flexDirection: 'row' }}
      onSubmit={(e) => {
        e.preventDefault()
        document.getElementById('results')?.scrollIntoView()
      }}
    >
      <Search size={16} />
      <input
        type="search"
        aria-label="搜索"
        placeholder={placeholder}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
      <button type="submit">搜索</button>
    </form>
  )
}
/** 渲染选项 items，val 为当前选项，set 接收新选择。 */
export function Tabs({ items, val, set }: any) {
  return (
    <div className="tags">
      {items.map((x: string) => (
        <button type="button" key={x} className={val === x ? 'primary' : ''} onClick={() => set(x)}>
          {x}
        </button>
      ))}
    </div>
  )
}
/** 以 key 在当前标签页缓存筛选条件，initial 为默认值；返回条件及合并更新方法。 */
export function useFilters(key: string, initial: Row) {
  const [v, set] = useState<Row>(() => JSON.parse(sessionStorage.getItem(key) || 'null') || initial)
  return [
    v,
    (p: Row) => {
      const next = { ...v, ...p }
      sessionStorage.setItem(key, JSON.stringify(next))
      set(next)
    },
  ] as const
}
/** 按状态文本 text 决定徽标样式。 */
export function Badge({ text }: { text: string }) {
  return (
    <span
      className={
        'status ' +
        (/失败|拒绝|死信|异常/.test(text) ? 'danger' : /冻结|待|重试|争议/.test(text) ? 'warn' : '')
      }
    >
      {text}
    </span>
  )
}
