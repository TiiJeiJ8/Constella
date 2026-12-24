// Shared by the pre-Vue shell and the Appearance thumbnails. Coordinates are
// relative to the centre of the artwork, independent of screen size and zoom.
const brand = new Image()
brand.src = new URL('icon/favicon.png', import.meta.url).href

const tau = Math.PI * 2
const mix = (from, to, progress) => from + (to - from) * progress
const phase = (time, start, end) => Math.max(0, Math.min(1, (time - start) / (end - start)))

function smooth(time, start, end) {
  const fraction = phase(time, start, end)
  return fraction * fraction * (3 - 2 * fraction)
}

function glide(time, start, end) {
  return 1 - (1 - phase(time, start, end)) ** 3
}

function settle(time, start, end) {
  const offset = phase(time, start, end) - 1
  return 1 + 1.92 * offset ** 3 + 0.92 * offset ** 2
}

function layer(ctx, opacity, draw) {
  if (opacity <= 0) return
  ctx.save()
  ctx.globalAlpha *= Math.min(opacity, 1)
  draw()
  ctx.restore()
}

function disc(ctx, x, y, radius, color) {
  if (radius <= 0) return
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, tau)
  ctx.fillStyle = color
  ctx.fill()
}

function box(ctx, x, y, width, height, radius, fill, border) {
  ctx.beginPath()
  ctx.roundRect(x, y, width, height, radius)
  ctx.fillStyle = fill
  ctx.fill()
  if (border) {
    ctx.strokeStyle = border
    ctx.lineWidth = 1
    ctx.stroke()
  }
}

function glow(ctx, x, y, size, color, power) {
  if (power <= 0) return
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, size)
  gradient.addColorStop(0, color)
  gradient.addColorStop(1, color + '00')
  layer(ctx, power, () => {
    ctx.fillStyle = gradient
    ctx.fillRect(x - size, y - size, 2 * size, 2 * size)
  })
}

function sparkle(ctx, x, y, size, color) {
  if (size <= 0) return
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size, size)
  ctx.beginPath()
  ctx.moveTo(0, -1.25)
  ctx.bezierCurveTo(0.11, -0.23, 0.22, -0.12, 1, 0)
  ctx.bezierCurveTo(0.22, 0.12, 0.11, 0.23, 0, 1.25)
  ctx.bezierCurveTo(-0.11, 0.23, -0.22, 0.12, -1, 0)
  ctx.bezierCurveTo(-0.22, -0.12, -0.11, -0.23, 0, -1.25)
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}

// The seven points follow the centreline of the 1280px brand asset, whose
// visible C is 765px high and optically centred at (610, 639).
const curve = [
  [215, -192],
  [30, -260],
  [-154, -184],
  [-230, 0],
  [-154, 184],
  [30, 260],
  [215, 192],
]
const launchPoints = [
  [96, -61],
  [18, -102],
  [-77, -85],
  [-111, -7],
  [-69, 69],
  [12, 96],
  [84, 52],
]
const accents = ['#50c9ff', '#7d9aff', '#b28aff', '#e986cf', '#f87291', '#ff916d', '#ffbe72']
const satellites = [
  // x, y, radius, colour index, connected star
  [-186, -45, 2.1, 1, 3],
  [-142, -111, 1.8, 1, 2],
  [-62, -151, 2, 2, 1],
  [72, -144, 2, 0, 1],
  [166, -92, 2.1, 0, 0],
  [187, -15, 1.7, 2, 6],
  [139, 62, 2, 6, 6],
  [97, 110, 1.9, 5, 5],
  [-104, 102, 1.6, 4, 4],
  [-174, 47, 2.2, 2, 3],
]

// Mask only the logo, never the stars or the cards behind it.
const plate = document.createElement('canvas')
plate.width = plate.height = 400
const mask = plate.getContext('2d')

function logo(ctx, height, progress, sheen) {
  if (progress <= 0) return
  mask.save()
  mask.clearRect(0, 0, 400, 400)
  mask.translate(200, 200)
  mask.scale(0.5, 0.5)
  mask.lineCap = mask.lineJoin = 'round'
  if (progress < 1) {
    mask.beginPath()
    for (const [x, y] of curve) mask.lineTo(x, y)
    mask.lineWidth = 12 + 324 * progress
    mask.stroke()
    mask.globalCompositeOperation = 'source-in'
  }
  if (brand.naturalWidth) {
    mask.drawImage(brand, -610, -639, 1280, 1280)
  } else {
    // The icon can still be decoding or unavailable on a cold web launch.
    const gradient = mask.createLinearGradient(100, -330, -100, 330)
    accents.forEach((color, index) => gradient.addColorStop(index / 6, color))
    mask.strokeStyle = gradient
    mask.lineWidth = 244
    mask.beginPath()
    mask.arc(30, 0, 260, -Math.PI / 4, (-7 * Math.PI) / 4, true)
    mask.stroke()
  }
  if (sheen > 0 && sheen < 1) {
    mask.globalCompositeOperation = 'source-atop'
    const x = mix(-640, 640, sheen)
    const stripe = mask.createLinearGradient(x - 160, 60, x + 160, -60)
    stripe.addColorStop(0, '#ffffff00')
    stripe.addColorStop(0.5, '#ffffff60')
    stripe.addColorStop(1, '#ffffff00')
    mask.fillStyle = stripe
    mask.fillRect(-400, -400, 800, 800)
  }
  mask.restore()
  const size = (height * 800) / 765
  ctx.drawImage(plate, -size / 2, -size / 2, size, size)
}

function portal(ctx, x, y, magnitude, intensity) {
  glow(ctx, x + 60 * magnitude, y - 55 * magnitude, 190 * magnitude, '#50c9ff', intensity * 0.12)
  glow(ctx, x - 60 * magnitude, y + 13 * magnitude, 205 * magnitude, '#ac75ff', intensity * 0.105)
  glow(ctx, x + 23 * magnitude, y + 65 * magnitude, 148 * magnitude, '#ff856b', intensity * 0.075)
}

function stars(ctx, time, dark) {
  const gather = smooth(time, 635, 1080)
  const fuse = smooth(time, 850, 1230)
  const height = 134 + 18 * (1 - smooth(time, 1080, 1530)) + 35 * (1 - fuse)
  const centerY = -39 * smooth(time, 790, 1400)
  const drift = glide(time, 40, 1000)
  const spread = 1 + 0.1 * drift - 0.26 * gather
  layer(ctx, 0.45 + 0.55 * glide(time, 0, 520), () => {
    portal(ctx, 0, centerY, 1.02 + 0.16 * (1 - gather), dark ? 1 : 0.72)
  })
  ctx.translate(0, centerY)
  const positions = curve.map(([u, v], i) => {
    const launch = launchPoints[i]
    const angle = i * 0.61 - 0.85
    const p = glide(time, i * 43, 475 + i * 43)
    return [
      mix(launch[0] + (1 - p) * 35 * Math.sin(angle), (u * height) / 765, gather),
      mix(launch[1] - (1 - p) * 37 * Math.cos(angle), (v * height) / 765, gather),
    ]
  })
  const starFade = 1 - smooth(time, 650, 1240)
  layer(ctx, starFade, () => {
    satellites.forEach(([x, y, radius, index, anchor], i) => {
      const a = smooth(time, 18 * i, 260 + i * 25)
      const u = x * spread,
        v = y * spread
      layer(ctx, a, () => {
        const [px, py] = positions[anchor]
        ctx.beginPath()
        ctx.moveTo(u, v)
        ctx.lineTo(mix(u, px, a), mix(v, py, a))
        ctx.strokeStyle = accents[index] + (dark ? '50' : '69')
        ctx.lineWidth = 1
        ctx.stroke()
        disc(ctx, u, v, radius, accents[index])
        if (i % 3 === 1) sparkle(ctx, u, v, 5.1, accents[index])
      })
    })
    for (let i = 0; i < 34; i++) {
      const angle = i * 2.4 + 0.08 * drift
      const distance = (130 + ((i * 37) % 166)) * spread
      const px = distance * Math.cos(angle),
        py = distance * 0.65 * Math.sin(angle)
      const strength = smooth(time, 6 * i, 6 * i + 300) * (0.52 + 0.35 * Math.cos(3 * angle + time / 200))
      layer(ctx, strength, () => disc(ctx, px, py, (i % 3) * 0.42 + 0.66, accents[i % 7]))
    }
  })
  layer(ctx, 1 - fuse, () => {
    ctx.lineCap = 'round'
    positions.slice(1).forEach(([x, y], i) => {
      const [prevX, prevY] = positions[i]
      const p = smooth(time, 85 + 82 * i, 280 + 82 * i)
      const track = ctx.createLinearGradient(prevX, prevY, x, y)
      track.addColorStop(0, accents[i])
      track.addColorStop(1, accents[i + 1])
      ctx.lineWidth = 2 + gather * 1.7
      ctx.strokeStyle = track
      ctx.beginPath()
      ctx.moveTo(prevX, prevY)
      ctx.lineTo(mix(prevX, x, p), mix(prevY, y, p))
      ctx.stroke()
      if (p > 0 && p < 1) sparkle(ctx, mix(prevX, x, p), mix(prevY, y, p), 6, dark ? '#fff' : accents[i])
    })
  })
  logo(ctx, height, fuse, phase(time, 1240, 1830))
  positions.forEach(([x, y], i) => {
    const start = i * 80
    const birth = glide(time, start, start + 235)
    const pulse = Math.sin(phase(time, start, start + 340) * Math.PI)
    const size = birth * (6.5 + (i % 3 === 0 ? 2.5 : 0) + 3 * pulse)
    layer(ctx, 1 - smooth(time, 900, 1100), () => {
      glow(ctx, x, y, 3.8 * size, accents[i], birth * (0.34 + pulse * 0.14))
      disc(ctx, x, y, size, accents[i])
      if (dark) disc(ctx, x, y, size * 0.52, '#ffffffdf')
      if (i % 3 === 0) sparkle(ctx, x, y, size * (1.55 + pulse * 0.7), dark ? '#fff' : accents[i])
    })
  })
  for (const [x, y, delay] of [
    [70, -56, 1090],
    [-82, 18, 1210],
    [86, -33, 1210],
  ]) {
    const p = phase(time, delay, delay + 640)
    const size = Math.sin(p * Math.PI) ** 2
    sparkle(ctx, x, y - 11 * p, size * (x === 70 ? 11 : 6), dark ? '#f8fdff' : '#79b3ff')
  }
}

function cardFace(ctx, width, height, dark, angle, accent) {
  ctx.rotate(angle)
  ctx.save()
  ctx.shadowColor = dark ? '#03061770' : '#25264523'
  ctx.shadowBlur = 22
  ctx.shadowOffsetY = 9
  const fill = ctx.createLinearGradient(0, -height / 2, 0, height / 2)
  fill.addColorStop(0, dark ? '#343649' : '#ffffff')
  fill.addColorStop(1, dark ? '#242639' : '#fafbff')
  box(ctx, -width / 2, -height / 2, width, height, 16, fill)
  ctx.restore()
  box(ctx, -width / 2, -height / 2, width, height, 16, '#00000000', accent + (dark ? '88' : '70'))
}

function note(ctx, dark) {
  cardFace(ctx, 127, 98, dark, -0.09, '#8e99f8')
  const toned = dark ? '#a7acde' : '#666ee7'
  box(ctx, -47, -32, 46, 9, 4.5, toned)
  const widths = [91, 78, 84, 52]
  widths.forEach((width, i) => box(ctx, -47, -10 + i * 12, width, 5, 2.5, dark ? '#8286a5' : '#bcc3db'))
}

function picture(ctx, dark) {
  cardFace(ctx, 128, 98, dark, 0.09, '#f3a2c7')
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(-55, -40, 110, 80, 10)
  ctx.clip()
  const sky = ctx.createLinearGradient(0, -40, 0, 40)
  sky.addColorStop(0, '#ad99eb')
  sky.addColorStop(0.43, '#fdacb5')
  sky.addColorStop(0.7, '#ffd496')
  ctx.fillStyle = sky
  ctx.fillRect(-55, -40, 110, 80)
  disc(ctx, 18, -9, 13, '#fff1c8')
  ctx.fillStyle = '#a277c2'
  ctx.beginPath()
  ctx.moveTo(-56, 18)
  ctx.quadraticCurveTo(-20, -10, 0, 10)
  ctx.quadraticCurveTo(20, 19, 56, -3)
  ctx.lineTo(56, 41)
  ctx.lineTo(-56, 41)
  ctx.fill()
  ctx.fillStyle = '#6558ac'
  ctx.beginPath()
  ctx.moveTo(-56, 2)
  ctx.bezierCurveTo(-20, 7, 0, 40, 56, 14)
  ctx.lineTo(56, 41)
  ctx.lineTo(-56, 41)
  ctx.fill()
  ctx.restore()
}

function cursor(ctx, x, y, color, flip) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(flip, 1)
  ctx.lineJoin = 'round'
  ctx.lineWidth = 2.2
  ctx.strokeStyle = '#fff'
  ctx.shadowColor = '#16193338'
  ctx.shadowBlur = 6
  ctx.shadowOffsetY = 3
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(7, 27)
  ctx.lineTo(13, 17)
  ctx.lineTo(26, 15)
  ctx.closePath()
  ctx.stroke()
  ctx.fill()
  ctx.restore()
}

function link(ctx, startX, startY, endX, endY, progress, color, dark) {
  if (progress <= 0) return
  const mid = (startX + endX) / 2
  const flow = 1 - progress
  const x = startX * flow ** 3 + 3 * mid * progress * flow + endX * progress ** 3
  const y = mix(startY, endY, 3 * progress ** 2 - 2 * progress ** 3)
  ctx.lineWidth = 2.7
  ctx.strokeStyle = color
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(startX, startY)
  ctx.bezierCurveTo(
    mix(startX, mid, progress),
    startY,
    mid + (startX - mid) * flow * flow,
    mix(startY, endY, progress ** 2),
    x,
    y,
  )
  ctx.stroke()
  disc(ctx, x, y, 5, color)
  disc(ctx, x, y, 2, dark ? '#232538' : 'white')
  disc(ctx, startX, startY, 5, color)
  disc(ctx, startX, startY, 2, dark ? '#232538' : 'white')
}

function cards(ctx, time, dark) {
  const blue = dark ? '#889aff' : '#6479f9',
    pink = dark ? '#ff91c1' : '#f471b1'
  const launch = settle(time, 90, 630)
  const arrive = settle(time, 165, 820)
  const second = settle(time, 260, 907)
  const leftX = mix(-299, -207, arrive),
    leftY = mix(-121, -79, arrive)
  const rightX = mix(318, 207, second),
    rightY = mix(46, -12, second)
  const attach = smooth(time, 487, 932)
  const join = smooth(time, 576, 1017)
  const light = glide(time, 40, 860)
  portal(ctx, 0, -50, 1.12, light * 0.9)
  layer(ctx, light, () => {
    for (let i = -19; i <= 19; i++) {
      for (let j = -9; j <= 9; j++) {
        const opacity = 1 - Math.hypot(i / 19, j / 9)
        if (opacity > 0)
          layer(ctx, opacity * (dark ? 0.32 : 0.44), () =>
            disc(ctx, i * 21, j * 21 - 47, 1.18, dark ? '#dbe2ff' : '#909abb'),
          )
      }
    }
  })
  layer(ctx, launch, () => {
    const scale = 0.65 + 0.35 * launch + 0.05 * Math.sin(phase(time, 920, 1210) * Math.PI)
    ctx.translate(0, -47)
    ctx.scale(scale, scale)
    cardFace(ctx, 134, 134, dark, 0, '#b4a0fe')
    layer(ctx, 0.33 + 0.67 * join, () => logo(ctx, 80 + 8 * join, 1, phase(time, 1020, 1620)))
  })
  layer(ctx, arrive, () => {
    ctx.translate(leftX, leftY)
    ctx.rotate(0.24 * (1 - arrive))
    note(ctx, dark)
  })
  layer(ctx, second, () => {
    ctx.translate(rightX, rightY)
    ctx.rotate(-0.21 * (1 - second))
    picture(ctx, dark)
  })
  link(ctx, leftX + 63, leftY - 6, -67, -47, attach, blue, dark)
  link(ctx, rightX - 64, rightY - 6, 67, -47, join, pink, dark)
  for (const sign of [-1, 1]) {
    const offset = sign < 0 ? 0 : 87
    const flash = phase(time, 920 + offset, 1320 + offset)
    const hue = sign < 0 ? blue : pink
    layer(ctx, (1 - flash) ** 2, () => {
      ctx.strokeStyle = hue
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(67 * sign, -47, 24 * flash, 0, tau)
      ctx.stroke()
    })
    const lift = glide(time, 1090 + offset, 1650 + offset)
    const present = smooth(time, 45 + offset, 218 + offset) * (1 - smooth(time, 1320 + offset, 1700 + offset))
    const pointerX = sign < 0 ? leftX + 28 - lift * 35 : rightX - 29 + lift * 31
    const pointerY = sign < 0 ? leftY + 25 + lift * 33 : rightY + 25 + lift * 26
    layer(ctx, present, () => cursor(ctx, pointerX, pointerY, sign < 0 ? '#596bfa' : '#eb59a4', -sign))
  }
}

// Render to a bounded transparent surface. CSS handles resizing, the wordmark
// and the handoff. A slow target keeps the last frame without an idle RAF loop.
export function draw(canvas, variant, { preview = false, animate = true, startTime = performance.now() }) {
  const ctx = canvas.getContext('2d')
  if (!ctx || !mask) return
  const isCards = variant === 'cards'
  const paint = isCards ? cards : stars
  const dark = document.documentElement.dataset.theme === 'dark'
  const posterTime = isCards ? 900 : 665
  const width = preview ? 640 : 790
  const height = preview ? 340 : 520
  const ratio = (Math.min(2, window.devicePixelRatio) * canvas.clientWidth) / width
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  let frame

  function render() {
    const elapsed = animate ? performance.now() - startTime : posterTime
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.save()
    ctx.translate(canvas.width / 2, canvas.height / 2)
    ctx.scale(ratio, ratio)
    if (preview && isCards && !animate) ctx.translate(0, 47)
    paint(ctx, elapsed, dark)
    ctx.restore()
    if (preview && animate && elapsed > 1000) {
      const appear = glide(elapsed, 1000, 1510)
      ctx.save()
      ctx.scale(ratio, ratio)
      ctx.font = '600 54px "Segoe UI", system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillStyle = dark ? '#f6f6ff' : '#161a2b'
      ctx.globalAlpha = appear
      ctx.fillText('Constella', width / 2, height / 2 + 106 + 15 * (1 - appear))
      ctx.restore()
    }
    if (animate && elapsed < 1840) frame = requestAnimationFrame(render)
  }

  render()
  if (!animate && !brand.complete) brand.addEventListener('load', render, { once: true })
  return () => {
    cancelAnimationFrame(frame)
    brand.removeEventListener('load', render)
    canvas.width = canvas.height = 0
  }
}
