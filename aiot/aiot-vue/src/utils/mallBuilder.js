/**
 * MallBuilder - 将建筑图数据程序化生成 Three.js 3D 建筑场景
 * 用墙壁围合房间、门洞连接通道、走廊地砖、楼梯台阶、出口标识
 */
import * as THREE from 'three'

const WALL_H = 3.0        // 墙壁高度
const WALL_T = 0.15       // 墙壁厚度
const ROOM_W = 5           // 房间宽度
const ROOM_D = 4           // 房间深度
const DOOR_W = 1.2         // 门洞宽度
const DOOR_H = 2.4         // 门洞高度
const SLAB_T = 0.25        // 楼板厚度
const CORRIDOR_W = 1.8     // 走廊地面宽度

const COLORS = {
  slab:      0x2a2f3a,
  roomFloor: 0x3b4252,
  wall:      0xd8dee9,
  wallEdge:  0x4c566a,
  door:      0x88c0d0,
  doorFrame: 0x5e81ac,
  exit:      0xa3be8c,
  exitGlow:  0x22c55e,
  stair:     0xebcb8b,
  elevator:  0xb48ead,
  corridor:  0x434c5e,
  corLine:   0x5e81ac,
  label:     '#eceff4',
  labelBg:   'rgba(46,52,64,0.85)',
}

export class MallBuilder {
  constructor(scene) {
    this.scene = scene
    this.floorGroups = new Map()
    this.nodePositions = new Map()
    this.nodeMeshes = new Map()
    this.allObjects = []
    this._nodeMap = new Map()
    this._edgeIndex = new Map()       // nodeKey → [connected nodeKeys]
    this._originalOpacities = new Map()
  }

  /* ─── normalize ──────────────────────────────────────────── */
  _normalize(nodes, edges) {
    const ns = nodes.map(n => ({
      ...n,
      floorId:  n.floorId  ?? n.floor_id,
      nodeKey:  n.nodeKey   ?? n.node_key,
      nodeType: n.nodeType  ?? n.node_type,
      isExit:   n.isExit    ?? n.is_exit,
      x: Number(n.x) || 0,
      y: Number(n.y) || 0,
      z: Number(n.z) || 0,
    }))
    const es = edges.map(e => ({
      ...e,
      fromNodeKey: e.fromNodeKey ?? e.from_node_key,
      toNodeKey:   e.toNodeKey   ?? e.to_node_key,
      width:       Number(e.width) || 2,
    }))
    return { ns, es }
  }

  /* ─── build ──────────────────────────────────────────────── */
  build(nodes, edges) {
    this.clear()
    const { ns, es } = this._normalize(nodes, edges)

    // 索引
    for (const n of ns) this._nodeMap.set(n.nodeKey, n)
    for (const e of es) {
      if (!this._edgeIndex.has(e.fromNodeKey)) this._edgeIndex.set(e.fromNodeKey, [])
      if (!this._edgeIndex.has(e.toNodeKey))   this._edgeIndex.set(e.toNodeKey, [])
      this._edgeIndex.get(e.fromNodeKey).push(e.toNodeKey)
      this._edgeIndex.get(e.toNodeKey).push(e.fromNodeKey)
    }

    // 按楼层分组
    const floorMap = new Map()
    for (const n of ns) {
      if (!floorMap.has(n.floorId)) floorMap.set(n.floorId, [])
      floorMap.get(n.floorId).push(n)
    }

    for (const [floorId, floorNodes] of floorMap) {
      const group = new THREE.Group()
      group.name = `floor-${floorId}`

      this._buildSlab(group, floorNodes, floorId)

      for (const node of floorNodes) {
        this._buildNodeArchitecture(group, node)
      }

      this.scene.add(group)
      this.floorGroups.set(floorId, group)
    }

    // 走廊通道连线
    for (const edge of es) {
      this._buildCorridor(edge)
    }
  }

  /* ─── 楼板 ──────────────────────────────────────────────── */
  _buildSlab(group, nodes, floorId) {
    if (!nodes.length) return
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
    let y = 0
    for (const n of nodes) {
      const hw = n.nodeType === 'room' ? ROOM_W / 2 + 1 : 2
      const hd = n.nodeType === 'room' ? ROOM_D / 2 + 1 : 2
      minX = Math.min(minX, n.x - hw)
      maxX = Math.max(maxX, n.x + hw)
      minZ = Math.min(minZ, n.z - hd)
      maxZ = Math.max(maxZ, n.z + hd)
      y = n.y
    }
    const pad = 3
    const w = (maxX - minX) + pad * 2
    const d = (maxZ - minZ) + pad * 2
    const cx = (minX + maxX) / 2
    const cz = (minZ + maxZ) / 2

    // 主楼板
    const slab = this._mesh(
      new THREE.BoxGeometry(w, SLAB_T, d),
      { color: COLORS.slab, roughness: 0.9 }
    )
    slab.position.set(cx, y - SLAB_T / 2, cz)
    slab.receiveShadow = true
    slab.name = `slab-${floorId}`
    group.add(slab)

    // 楼板边缘线
    const edgeGeo = new THREE.EdgesGeometry(slab.geometry)
    const edgeLine = new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({ color: COLORS.wallEdge, transparent: true, opacity: 0.3 }))
    edgeLine.position.copy(slab.position)
    group.add(edgeLine)
    this.allObjects.push(slab, edgeLine)
  }

  /* ─── 建筑化节点 ────────────────────────────────────────── */
  _buildNodeArchitecture(group, node) {
    const y = node.y
    switch (node.nodeType) {
      case 'room':     this._buildRoom(group, node); break
      case 'corridor': this._buildCorridorNode(group, node); break
      case 'exit':     this._buildExit(group, node); break
      case 'stair':    this._buildStair(group, node); break
      case 'elevator': this._buildElevator(group, node); break
      default:         this._buildRoom(group, node); break
    }
    this.nodePositions.set(node.nodeKey, new THREE.Vector3(node.x, y + 0.15, node.z))
  }

  /* ─── 房间：地板 + 四面墙（有门洞） ──────────────────────── */
  _buildRoom(group, node) {
    const { x, y, z, nodeKey } = node
    const hw = ROOM_W / 2, hd = ROOM_D / 2

    // 房间地板
    const floor = this._mesh(
      new THREE.PlaneGeometry(ROOM_W, ROOM_D),
      { color: COLORS.roomFloor, roughness: 0.85, side: THREE.DoubleSide }
    )
    floor.rotation.x = -Math.PI / 2
    floor.position.set(x, y + 0.01, z)
    floor.receiveShadow = true
    group.add(floor)
    this.allObjects.push(floor)

    // 找到与本节点相连的邻居，确定门的方向
    const neighbors = this._edgeIndex.get(nodeKey) || []
    const doorDirs = new Set()
    for (const nk of neighbors) {
      const nb = this._nodeMap.get(nk)
      if (!nb) continue
      const dx = nb.x - x, dz = nb.z - z
      if (Math.abs(dx) > Math.abs(dz)) {
        doorDirs.add(dx > 0 ? 'east' : 'west')
      } else {
        doorDirs.add(dz > 0 ? 'south' : 'north')
      }
    }

    // 四面墙，有门洞的墙分成三段（左墙段 + 门楣 + 右墙段）
    const walls = [
      { dir: 'north', px: x, pz: z - hd, rx: 0,            len: ROOM_W, axis: 'x' },
      { dir: 'south', px: x, pz: z + hd, rx: 0,            len: ROOM_W, axis: 'x' },
      { dir: 'west',  px: x - hw, pz: z, rx: Math.PI / 2,  len: ROOM_D, axis: 'z' },
      { dir: 'east',  px: x + hw, pz: z, rx: Math.PI / 2,  len: ROOM_D, axis: 'z' },
    ]

    for (const w of walls) {
      if (doorDirs.has(w.dir)) {
        this._buildWallWithDoor(group, w, y)
      } else {
        this._buildSolidWall(group, w, y)
      }
    }

    // 标签
    const mainMesh = floor
    mainMesh.name = nodeKey
    mainMesh.userData = { node }
    this.nodeMeshes.set(nodeKey, mainMesh)

    this._addLabel(group, node.name, x, y + WALL_H + 0.6, z, 'room')
  }

  _buildSolidWall(group, w, y) {
    const wall = this._mesh(
      new THREE.BoxGeometry(w.len, WALL_H, WALL_T),
      { color: COLORS.wall, roughness: 0.7, transparent: true, opacity: 0.75 }
    )
    wall.rotation.y = w.rx
    wall.position.set(w.px, y + WALL_H / 2, w.pz)
    wall.castShadow = true
    group.add(wall)
    this.allObjects.push(wall)

    // 墙顶边线
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(wall.geometry),
      new THREE.LineBasicMaterial({ color: COLORS.wallEdge, transparent: true, opacity: 0.5 })
    )
    edge.rotation.y = w.rx
    edge.position.copy(wall.position)
    group.add(edge)
    this.allObjects.push(edge)
  }

  _buildWallWithDoor(group, w, y) {
    const halfDoor = DOOR_W / 2
    const sideLen = (w.len - DOOR_W) / 2

    // 左段
    if (sideLen > 0.01) {
      this._placeWallSegment(group, w, y, -halfDoor - sideLen / 2, sideLen)
    }

    // 右段
    if (sideLen > 0.01) {
      this._placeWallSegment(group, w, y, halfDoor + sideLen / 2, sideLen)
    }

    // 门楣（门洞上方）
    const lintelH = WALL_H - DOOR_H
    if (lintelH > 0.01) {
      this._placeWallSegment(group, w, y + DOOR_H, 0, DOOR_W, lintelH)
    }

    // 门框
    this._buildDoorFrame(group, w, y)
  }

  _placeWallSegment(group, w, y, localOffset, segLen, segH) {
    const h = segH || WALL_H
    const seg = this._mesh(
      new THREE.BoxGeometry(segLen, h, WALL_T),
      { color: COLORS.wall, roughness: 0.7, transparent: true, opacity: 0.75 }
    )
    seg.castShadow = true

    if (w.axis === 'x') {
      seg.position.set(w.px + localOffset, y + h / 2, w.pz)
    } else {
      seg.rotation.y = Math.PI / 2
      seg.position.set(w.px, y + h / 2, w.pz + localOffset)
    }
    group.add(seg)
    this.allObjects.push(seg)
  }

  _buildDoorFrame(group, w, y) {
    const frameMat = { color: COLORS.doorFrame, roughness: 0.4, metalness: 0.3 }
    const frameT = 0.08
    const frameW = 0.1

    // 左柱、右柱、横梁
    const parts = [
      { dx: -DOOR_W / 2, dy: DOOR_H / 2, w: frameW, h: DOOR_H, d: WALL_T + frameT },
      { dx: DOOR_W / 2,  dy: DOOR_H / 2, w: frameW, h: DOOR_H, d: WALL_T + frameT },
      { dx: 0,           dy: DOOR_H,     w: DOOR_W + frameW * 2, h: frameW, d: WALL_T + frameT },
    ]

    for (const p of parts) {
      const m = this._mesh(new THREE.BoxGeometry(p.w, p.h, p.d), frameMat)
      if (w.axis === 'x') {
        m.position.set(w.px + p.dx, y + p.dy, w.pz)
      } else {
        m.rotation.y = Math.PI / 2
        m.position.set(w.px, y + p.dy, w.pz + p.dx)
      }
      group.add(m)
      this.allObjects.push(m)
    }

    // 门板（半开）
    const doorPanel = this._mesh(
      new THREE.BoxGeometry(DOOR_W * 0.48, DOOR_H - 0.1, 0.06),
      { color: COLORS.door, roughness: 0.5, transparent: true, opacity: 0.6 }
    )
    const doorPivot = new THREE.Group()
    doorPivot.add(doorPanel)
    doorPanel.position.x = DOOR_W * 0.24
    doorPanel.position.y = DOOR_H / 2
    doorPivot.rotation.y = w.axis === 'x' ? -0.6 : (Math.PI / 2 - 0.6)

    if (w.axis === 'x') {
      doorPivot.position.set(w.px - DOOR_W / 2, y, w.pz)
    } else {
      doorPivot.position.set(w.px, y, w.pz - DOOR_W / 2)
    }
    group.add(doorPivot)
    this.allObjects.push(doorPanel)
  }

  /* ─── 走廊节点：地砖标记 ─────────────────────────────────── */
  _buildCorridorNode(group, node) {
    const tile = this._mesh(
      new THREE.CircleGeometry(0.6, 6),
      { color: COLORS.corridor, roughness: 0.8, side: THREE.DoubleSide }
    )
    tile.rotation.x = -Math.PI / 2
    tile.position.set(node.x, node.y + 0.02, node.z)
    tile.name = node.nodeKey
    tile.userData = { node }
    group.add(tile)
    this.allObjects.push(tile)
    this.nodeMeshes.set(node.nodeKey, tile)

    this._addLabel(group, node.name, node.x, node.y + 1.5, node.z, 'corridor')
  }

  /* ─── 出口：门框 + 绿色发光标识 + EXIT 指示牌 ──────────── */
  _buildExit(group, node) {
    const { x, y, z } = node

    // 出口地面标识
    const glow = this._mesh(
      new THREE.PlaneGeometry(2.2, 1.5),
      { color: COLORS.exitGlow, emissive: COLORS.exitGlow, emissiveIntensity: 0.3, roughness: 0.6, side: THREE.DoubleSide }
    )
    glow.rotation.x = -Math.PI / 2
    glow.position.set(x, y + 0.02, z)
    group.add(glow)
    this.allObjects.push(glow)

    // 门框
    const frameColor = { color: COLORS.exit, roughness: 0.4, metalness: 0.2 }
    const pillarGeo = new THREE.BoxGeometry(0.15, DOOR_H + 0.3, 0.3)
    const lintelGeo = new THREE.BoxGeometry(DOOR_W + 0.5, 0.2, 0.3)

    const lp = this._mesh(pillarGeo, frameColor)
    lp.position.set(x - DOOR_W / 2 - 0.2, y + (DOOR_H + 0.3) / 2, z)
    const rp = this._mesh(pillarGeo, frameColor)
    rp.position.set(x + DOOR_W / 2 + 0.2, y + (DOOR_H + 0.3) / 2, z)
    const lt = this._mesh(lintelGeo, frameColor)
    lt.position.set(x, y + DOOR_H + 0.3, z)
    group.add(lp, rp, lt)
    this.allObjects.push(lp, rp, lt)

    // EXIT 指示牌
    const signGeo = new THREE.BoxGeometry(1.6, 0.5, 0.06)
    const signMat = new THREE.MeshStandardMaterial({
      color: COLORS.exitGlow, emissive: COLORS.exitGlow, emissiveIntensity: 0.8,
      roughness: 0.3,
    })
    const sign = new THREE.Mesh(signGeo, signMat)
    sign.position.set(x, y + DOOR_H + 0.7, z)
    sign.name = node.nodeKey
    sign.userData = { node }
    group.add(sign)
    this.allObjects.push(sign)
    this.nodeMeshes.set(node.nodeKey, sign)

    // 点光源
    const light = new THREE.PointLight(COLORS.exitGlow, 2, 8)
    light.position.set(x, y + DOOR_H + 1, z)
    group.add(light)
    this.allObjects.push(light)

    this._addLabel(group, node.name, x, y + WALL_H + 1, z, 'exit')
  }

  /* ─── 楼梯：台阶几何 ───────────────────────────────────── */
  _buildStair(group, node) {
    const { x, y, z } = node
    const steps = 6
    const stepW = 2.0, stepD = 0.4, stepH = 0.25
    const stairGroup = new THREE.Group()

    for (let i = 0; i < steps; i++) {
      const step = this._mesh(
        new THREE.BoxGeometry(stepW, stepH, stepD),
        { color: COLORS.stair, roughness: 0.6 }
      )
      step.position.set(0, i * stepH + stepH / 2, i * stepD - steps * stepD / 2 + stepD / 2)
      step.castShadow = true
      stairGroup.add(step)
      this.allObjects.push(step)
    }

    // 扶手
    const railGeo = new THREE.BoxGeometry(0.06, steps * stepH + 0.5, steps * stepD + 0.4)
    const railMat = { color: 0x81a1c1, roughness: 0.3, metalness: 0.5 }
    const lRail = this._mesh(railGeo, railMat)
    lRail.position.set(-stepW / 2 - 0.05, steps * stepH / 2 + 0.25, 0)
    const rRail = this._mesh(railGeo, railMat)
    rRail.position.set(stepW / 2 + 0.05, steps * stepH / 2 + 0.25, 0)
    stairGroup.add(lRail, rRail)
    this.allObjects.push(lRail, rRail)

    stairGroup.position.set(x, y, z)
    stairGroup.name = node.nodeKey
    stairGroup.userData = { node }
    group.add(stairGroup)
    this.nodeMeshes.set(node.nodeKey, stairGroup)

    this._addLabel(group, node.name, x, y + steps * stepH + 1.5, z, 'stair')
  }

  /* ─── 电梯：箱体 + 门 ─────────────────────────────────── */
  _buildElevator(group, node) {
    const { x, y, z } = node
    const eW = 2.0, eD = 2.0, eH = WALL_H

    // 电梯井壁
    const wallMat = { color: COLORS.elevator, roughness: 0.5, transparent: true, opacity: 0.35 }
    const back = this._mesh(new THREE.BoxGeometry(eW, eH, WALL_T), wallMat)
    back.position.set(x, y + eH / 2, z - eD / 2)
    const left = this._mesh(new THREE.BoxGeometry(WALL_T, eH, eD), wallMat)
    left.position.set(x - eW / 2, y + eH / 2, z)
    const right = this._mesh(new THREE.BoxGeometry(WALL_T, eH, eD), wallMat)
    right.position.set(x + eW / 2, y + eH / 2, z)
    group.add(back, left, right)
    this.allObjects.push(back, left, right)

    // 电梯门（双开）
    const doorMat = { color: 0x81a1c1, roughness: 0.2, metalness: 0.6 }
    const ld = this._mesh(new THREE.BoxGeometry(eW / 2 - 0.1, DOOR_H, 0.05), doorMat)
    ld.position.set(x - eW / 4 - 0.05, y + DOOR_H / 2, z + eD / 2)
    const rd = this._mesh(new THREE.BoxGeometry(eW / 2 - 0.1, DOOR_H, 0.05), doorMat)
    rd.position.set(x + eW / 4 + 0.05, y + DOOR_H / 2, z + eD / 2)
    group.add(ld, rd)
    this.allObjects.push(ld, rd)

    ld.name = node.nodeKey
    ld.userData = { node }
    this.nodeMeshes.set(node.nodeKey, ld)

    this._addLabel(group, node.name, x, y + eH + 0.6, z, 'elevator')
  }

  /* ─── 走廊通道：地面条带 + 中心线 ──────────────────────── */
  _buildCorridor(edge) {
    const fromNode = this._nodeMap.get(edge.fromNodeKey)
    const toNode   = this._nodeMap.get(edge.toNodeKey)
    if (!fromNode || !toNode) return

    // 跨层连接不画走廊
    if (fromNode.floorId !== toNode.floorId) return

    const from = new THREE.Vector3(fromNode.x, fromNode.y, fromNode.z)
    const to   = new THREE.Vector3(toNode.x, toNode.y, toNode.z)
    const dir  = new THREE.Vector3().subVectors(to, from)
    const len  = dir.length()
    if (len < 0.01) return
    dir.normalize()

    const mid = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5)
    const angle = Math.atan2(dir.x, dir.z)
    const corridorWidth = Math.min(edge.width || CORRIDOR_W, 3)

    // 地面条带
    const strip = this._mesh(
      new THREE.PlaneGeometry(corridorWidth, len),
      { color: COLORS.corridor, roughness: 0.85, side: THREE.DoubleSide, transparent: true, opacity: 0.5 }
    )
    strip.rotation.x = -Math.PI / 2
    strip.rotation.z = -angle
    strip.position.set(mid.x, fromNode.y + 0.015, mid.z)
    strip.name = `corridor-${edge.fromNodeKey}-${edge.toNodeKey}`

    // 中心虚线
    const dashPoints = [
      new THREE.Vector3(from.x, from.y + 0.03, from.z),
      new THREE.Vector3(to.x, to.y + 0.03, to.z),
    ]
    const dashGeo = new THREE.BufferGeometry().setFromPoints(dashPoints)
    const dashMat = new THREE.LineDashedMaterial({
      color: COLORS.corLine, dashSize: 0.5, gapSize: 0.3, transparent: true, opacity: 0.7,
    })
    const dash = new THREE.Line(dashGeo, dashMat)
    dash.computeLineDistances()
    dash.name = `edge-${edge.fromNodeKey}-${edge.toNodeKey}`

    const floorGroup = this.floorGroups.get(fromNode.floorId)
    const target = floorGroup || this.scene
    target.add(strip)
    target.add(dash)
    this.allObjects.push(strip, dash)
  }

  /* ─── 标签（带背景色、根据类型调色） ───────────────────── */
  _addLabel(group, text, x, y, z, type) {
    const canvas = document.createElement('canvas')
    const scale = 2
    canvas.width = 512 * scale
    canvas.height = 80 * scale
    const ctx = canvas.getContext('2d')

    // 背景胶囊
    const bgColors = {
      room: 'rgba(94,129,172,0.9)',
      corridor: 'rgba(76,86,106,0.8)',
      exit: 'rgba(163,190,140,0.95)',
      stair: 'rgba(235,203,139,0.9)',
      elevator: 'rgba(180,142,173,0.9)',
    }
    const bg = bgColors[type] || COLORS.labelBg
    const r = 24 * scale
    const pw = 40 * scale, ph = 10 * scale
    const bw = canvas.width - pw * 2
    const bh = canvas.height - ph * 2

    ctx.beginPath()
    ctx.roundRect(pw, ph, bw, bh, r)
    ctx.fillStyle = bg
    ctx.fill()

    ctx.fillStyle = COLORS.label
    ctx.font = `bold ${28 * scale}px "Microsoft YaHei", "PingFang SC", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, canvas.width / 2, canvas.height / 2)

    const texture = new THREE.CanvasTexture(canvas)
    texture.minFilter = THREE.LinearFilter
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, sizeAttenuation: true })
    )
    sprite.position.set(x, y, z)
    sprite.scale.set(5, 0.8, 1)
    group.add(sprite)
    this.allObjects.push(sprite)
  }

  /* ─── 工具 ─────────────────────────────────────────────── */
  _mesh(geo, matOpts) {
    const mat = new THREE.MeshStandardMaterial(matOpts)
    return new THREE.Mesh(geo, mat)
  }

  /* ─── 楼层高亮 ─────────────────────────────────────────── */
  highlightFloor(floorId) {
    for (const [fid, group] of this.floorGroups) {
      const isCurrent = fid === floorId
      group.traverse(child => {
        if (!child.material) return
        if (child.name && child.name.startsWith('edge-')) return
        const mats = Array.isArray(child.material) ? child.material : [child.material]
        for (const m of mats) {
          if (m.opacity === undefined) continue
          // 存储原始 opacity
          const key = child.uuid + '-' + mats.indexOf(m)
          if (!this._originalOpacities.has(key)) {
            this._originalOpacities.set(key, m.opacity)
          }
          m.opacity = isCurrent ? this._originalOpacities.get(key) : 0.08
          m.transparent = true
          m.needsUpdate = true
        }
      })
    }
  }

  resetOpacity() {
    for (const [fid, group] of this.floorGroups) {
      group.traverse(child => {
        if (!child.material) return
        const mats = Array.isArray(child.material) ? child.material : [child.material]
        for (const m of mats) {
          const key = child.uuid + '-' + mats.indexOf(m)
          if (this._originalOpacities.has(key)) {
            m.opacity = this._originalOpacities.get(key)
            m.needsUpdate = true
          }
        }
      })
    }
  }

  /**
   * 火灾模式：电梯标红禁用 / 恢复正常
   */
  setFireMode(enabled) {
    for (const [key, node] of this._nodeMap) {
      if (node.nodeType !== 'elevator') continue
      const mesh = this.nodeMeshes.get(key)
      if (!mesh) continue

      // 仅遍历电梯自身及其直接子级，不要向上爬到整个楼层分组
      // 之前 mesh.parent?.isGroup 会匹配到 floor-X 分组，导致整层变红
      const target = mesh.isGroup ? mesh : mesh
      const targets = [target]
      // 同时找到同一电梯井的其他部件（同位置的 mesh）
      const floorGroup = this.floorGroups.get(node.floorId)
      if (floorGroup) {
        floorGroup.children.forEach(child => {
          if (child === target) return
          if (!child.isMesh) return
          // 判断是否属于同一电梯（位置接近）
          const dx = Math.abs(child.position.x - node.x)
          const dz = Math.abs(child.position.z - node.z)
          if (dx < 1.5 && dz < 1.5 && child.position.y > node.y - 0.5) {
            targets.push(child)
          }
        })
      }
      targets.forEach(t => t.traverse(child => {
        if (!child.material) return
        const mats = Array.isArray(child.material) ? child.material : [child.material]
        for (const m of mats) {
          if (enabled) {
            m._origColor = m._origColor || m.color.getHex()
            m._origOpacity = m._origOpacity ?? m.opacity
            m.color.set(0x991b1b)
            m.emissive?.set(0xef4444)
            m.emissiveIntensity = 0.4
            m.opacity = 0.25
            m.transparent = true
          } else {
            if (m._origColor !== undefined) m.color.set(m._origColor)
            if (m._origOpacity !== undefined) m.opacity = m._origOpacity
            if (m.emissive) { m.emissive.set(0x000000); m.emissiveIntensity = 0 }
          }
          m.needsUpdate = true
        }
      }))

      // 添加/移除禁用标记精灵
      const markerName = `fire-disabled-${key}`
      const existing = this.scene.getObjectByName(markerName)
      if (enabled && !existing) {
        const canvas = document.createElement('canvas')
        canvas.width = 128; canvas.height = 128
        const ctx = canvas.getContext('2d')
        ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 12; ctx.lineCap = 'round'
        ctx.beginPath(); ctx.moveTo(20, 20); ctx.lineTo(108, 108); ctx.stroke()
        ctx.beginPath(); ctx.moveTo(108, 20); ctx.lineTo(20, 108); ctx.stroke()
        // 圆圈
        ctx.beginPath(); ctx.arc(64, 64, 50, 0, Math.PI * 2)
        ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 8; ctx.stroke()
        const tex = new THREE.CanvasTexture(canvas)
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }))
        sprite.position.set(node.x, node.y + 2, node.z)
        sprite.scale.set(2, 2, 1)
        sprite.name = markerName
        this.scene.add(sprite)
        this.allObjects.push(sprite)
      } else if (!enabled && existing) {
        this.scene.remove(existing)
        if (existing.material?.map) existing.material.map.dispose()
        if (existing.material) existing.material.dispose()
        this.allObjects = this.allObjects.filter(o => o !== existing)
      }
    }
  }

  getNodePositions() {
    return this.nodePositions
  }

  clear() {
    for (const obj of this.allObjects) {
      if (obj.parent) obj.parent.remove(obj)
      else this.scene.remove(obj)
      if (obj.geometry) obj.geometry.dispose()
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
        for (const m of mats) {
          if (m.map) m.map.dispose()
          m.dispose()
        }
      }
    }
    this.allObjects = []
    this.floorGroups.clear()
    this.nodePositions.clear()
    this.nodeMeshes.clear()
    this._nodeMap.clear()
    this._edgeIndex.clear()
    this._originalOpacities.clear()
  }
}
