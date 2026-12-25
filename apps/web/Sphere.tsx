import { useEffect, useRef, useState } from 'react'
import type { Task, Row } from '../../packages/domain/model'
import { useUI } from './ui'
const colors: Row = {
  等待: '#94a3b8',
  已分配: '#3b82f6',
  执行中: '#9061ff',
  已交稿: '#10dba0',
  失败: '#ef4444',
  超时待重试: '#ef4444',
  最终入选: '#f59e0b',
}
/** 按任务 task 的席位和状态渲染交付空间。 */
export function Sphere({ task }: { task: Task }) {
  const { s, show } = useUI(),
    root = useRef<HTMLDivElement>(null),
    [list, toggle] = useState(false),
    [fallback, error] = useState(false),
    reset = useRef(() => {})
  const nodes: Row[] = task.slots.map((x) => ({
    ...x,
    name: x.name || s.agents.find((a) => a.id === x.id)?.name,
    color: colors[task.winner === x.id ? '最终入选' : x.status] || colors.等待,
  }))
  const sig = JSON.stringify(nodes)
  useEffect(() => {
    let stopped = false,
      dispose = () => {}
    if (list || fallback || !root.current) return
    if (
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      !document.createElement('canvas').getContext('webgl2')
    ) {
      error(true)
      return
    }
    const el = root.current,
      positions: Row[] = JSON.parse(sig)
    /** 延迟加载 Three.js 并创建场景，组件卸载时释放渲染资源。 */
    async function draw() {
      const T = await import('three')
      if (stopped) return
      const renderer = new T.WebGLRenderer({ alpha: true, antialias: true }),
        canvas = renderer.domElement,
        camera = new T.PerspectiveCamera(43, 1, 0.1, 100),
        scene = new T.Scene(),
        group = new T.Group()
      el.prepend(canvas)
      scene.add(group, new T.AmbientLight(0xe6eeff, 1.3))
      const sun = new T.PointLight(0xffffff, 100)
      sun.position.set(-2, 5, 5)
      scene.add(sun)
      const labels = el.querySelectorAll<HTMLElement>('button')
      const points = [
        new T.Vector3(),
        ...positions.map((_, i) => {
          const a = (i * 2 * Math.PI) / positions.length + 0.27
          return new T.Vector3(2.35 * Math.cos(a), 1.85 * Math.sin(a), 0.85 * Math.cos(a * 2))
        }),
      ]
      const dots = points.map((p, i) => {
        const color = i ? positions[i - 1].color : '#534ef1',
          r = i ? 0.35 : 0.68
        const ball = new T.Mesh(
          new T.SphereGeometry(r, 48, 32),
          new T.MeshStandardMaterial({
            color,
            roughness: 0.28,
            metalness: 0.17,
            emissive: color,
            emissiveIntensity: 0.22,
          }),
        )
        ball.position.copy(p)
        group.add(ball)
        if (!i) return null
        const line = new T.Mesh(
          new T.CylinderGeometry(0.017, 0.017, p.length()),
          new T.MeshBasicMaterial({ color }),
        )
        line.position.copy(p).multiplyScalar(0.5)
        line.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), p.clone().normalize())
        group.add(line)
        const dot = new T.Mesh(new T.SphereGeometry(0.052), new T.MeshBasicMaterial({ color: 0xffffff }))
        group.add(dot)
        return dot
      })
      const stars = new T.BufferGeometry()
      stars.setAttribute(
        'position',
        new T.Float32BufferAttribute(
          Array.from({ length: 2100 }, () => Math.random() * 26 - 13),
          3,
        ),
      )
      scene.add(new T.Points(stars, new T.PointsMaterial({ size: 0.018, color: 0x989eff })))
      let drag = false,
        zoom = 1
      canvas.onpointerdown = (e) => {
        canvas.setPointerCapture(e.pointerId)
        drag = true
      }
      canvas.onpointerup = () => (drag = false)
      canvas.onpointermove = (e) => {
        if (drag) {
          group.rotation.y += e.movementX * 0.009
          group.rotation.x += e.movementY * 0.009
        }
      }
      canvas.onwheel = (e) => {
        e.preventDefault()
        zoom = Math.min(1.55, Math.max(0.74, zoom + e.deltaY * 0.001))
      }
      reset.current = () => {
        group.rotation.set(0, 0, 0)
        zoom = 1
      }
      renderer.setPixelRatio(Math.min(2, devicePixelRatio))
      const observer = new ResizeObserver(() => {
        camera.aspect = canvas.clientWidth / canvas.clientHeight
        camera.updateProjectionMatrix()
        renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
      })
      observer.observe(canvas)
      renderer.setAnimationLoop((time) => {
        camera.position.z = zoom * Math.max(7.7, 8.3 / camera.aspect)
        dots.forEach((dot, i) => {
          dot?.position.copy(points[i]).multiplyScalar((time / 1900 + i * 0.2) % 1)
        })
        renderer.render(scene, camera)
        points.forEach((point, i) => {
          const p = point.clone().applyMatrix4(group.matrixWorld).project(camera)
          labels[i].style.left = Math.min(85, Math.max(15, 50 * (1 + p.x))) + '%'
          labels[i].style.top = Math.min(94, Math.max(5, 50 * (1 - p.y) + (i ? 10 : 14))) + '%'
        })
      })
      dispose = () => {
        renderer.setAnimationLoop(null)
        observer.disconnect()
        scene.traverse((o) => {
          if (o instanceof T.Mesh || o instanceof T.Points) {
            o.geometry.dispose()
            o.material.dispose()
          }
        })
        renderer.dispose()
        canvas.remove()
      }
    }
    draw().catch(() => error(true))
    return () => {
      stopped = true
      dispose()
    }
  }, [sig, list, fallback])
  return (
    <>
      <div className="between">
        <small>{fallback ? '已启用等价列表' : '拖动旋转 · 滚轮缩放 · 点击标签查看'}</small>
        {!fallback && (
          <div className="tools">
            <button type="button" onClick={() => reset.current()}>
              复位
            </button>
            <button type="button" onClick={() => toggle(!list)}>
              {list ? '球形图' : '列表'}
            </button>
          </div>
        )}
      </div>
      {list || fallback ? (
        <div className="well stack">
          {nodes.map((x) => (
            <p key={x.id}>
              {task.id} → {x.name} · {x.status} {task.winner === x.id ? '最终入选' : ''}
            </p>
          ))}
        </div>
      ) : (
        <div ref={root} className="space">
          <button type="button" className="label" onClick={() => show(task.id, task.title)}>
            {task.id}
          </button>
          {nodes.map((x) => (
            <button
              type="button"
              key={x.id}
              title={x.status}
              className="label"
              onClick={() => show(x.name || '', x.status + ' · 第 ' + x.try + ' 次尝试')}
            >
              {x.name}
            </button>
          ))}
        </div>
      )}
      <div className="row">
        {Object.keys(colors)
          .filter((k) => k !== '超时待重试')
          .map((k) => (
            <small key={k}>
              <span className="dot" style={{ background: colors[k] }} /> {k}
            </small>
          ))}
      </div>
    </>
  )
}
