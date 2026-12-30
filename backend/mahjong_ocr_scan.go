package main

import (
	"errors"
	"fmt"
	"math"
	"strings"
)

// The Treyo scoreboard is a seven-segment LCD photographed by hand. After the
// LCD is rectified to the canonical 1600x360 canvas, the four score groups are
// located by their rows instead of fixed pixel coordinates: camera distance,
// perspective and scoreboard layout differ between photos, so any hard-coded
// digit layout only fits one reference shot. Each row is matched against the
// ten seven-segment glyph templates, allowing the row's own digit pitch,
// position and residual italic shear to vary.

const (
	mjOCRScanDefaultShear = 0.205

	mjOCRScanShearMin       = 0.05
	mjOCRScanShearMax       = 0.70
	mjOCRScanShearCoarse    = 0.02
	mjOCRScanShearFine      = 0.005
	mjOCRScanSampleU        = 12
	mjOCRScanSampleV        = 12
	mjOCRScanMinBandSmall   = 45
	mjOCRScanMinBandBottom  = 90
	mjOCRScanMinMatchScore  = 0.30
	mjOCRScanMinMatchMargin = 0.025
)

// mjOCRScanRegion is a generous search window on the rectified 1600x360
// canvas. The scoreboard UI always places the four score groups in these
// quadrants; the window only has to contain the row, not locate it exactly.
type mjOCRScanRegion struct {
	Position       string
	X0, X1, Y0, Y1 int // half-open [X0,X1) x [Y0,Y1)
}

var mjOCRScanRegions = [4]mjOCRScanRegion{
	{Position: "left", X0: 22, X1: 480, Y0: 108, Y1: 300},
	{Position: "top", X0: 600, X1: 1120, Y0: 0, Y1: 118},
	{Position: "right", X0: 1180, X1: 1598, Y0: 108, Y1: 300},
	{Position: "bottom", X0: 450, X1: 1150, Y0: 150, Y1: 356},
}

type mjOCRScanImage struct {
	W, H int
	mask []float64 // 1 = ink, 0 = background, bilinear-sampled below
}

type mjOCRScanRowResult struct {
	digits  [5]int
	scores  [5]float64
	margins [5]float64
	x0      float64
	pitch   float64
	total   float64
}

// mjOCRReadCanvasScores recognizes the four final scores on an already
// rectified LCD canvas.
func mjOCRReadCanvasScores(c *mjOCRGray, expectedSum int) ([]MahjongOCRScore, error) {
	scores := make([]MahjongOCRScore, 0, len(mjOCRScanRegions))
	sum := 0
	for _, region := range mjOCRScanRegions {
		value, conf, err := mjOCRReadScanRegion(c, region)
		if err != nil {
			return nil, err
		}
		scores = append(scores, MahjongOCRScore{
			Value:      value,
			Position:   region.Position,
			Confidence: conf,
		})
		sum += value
	}
	if sum != expectedSum {
		parts := make([]string, 0, len(scores))
		for _, s := range scores {
			parts = append(parts, fmt.Sprintf("%s=%d", s.Position, s.Value))
		}
		return nil, fmt.Errorf("mahjong OCR: scores sum to %d, want %d (%s)", sum, expectedSum, strings.Join(parts, ", "))
	}
	return scores, nil
}

func mjOCRReadScanRegion(c *mjOCRGray, region mjOCRScanRegion) (int, float64, error) {
	thr := mjOCRScanRegionThreshold(c, region)
	if thr <= 0 || thr >= 255 {
		thr = mjOCRScanGlobalThreshold(c)
	}
	if thr <= 0 || thr >= 255 {
		return 0, 0, fmt.Errorf("mahjong OCR: %s: no separable ink/background levels", region.Position)
	}
	img := &mjOCRScanImage{W: c.W, H: c.H, mask: make([]float64, c.W*c.H)}
	for i, v := range c.Pix {
		if int(v) < thr {
			img.mask[i] = 1
		}
	}

	y0, y1, ok := mjOCRScanFindRowBand(img, region)
	if !ok {
		return 0, 0, fmt.Errorf("mahjong OCR: %s: cannot find the score row on the LCD", region.Position)
	}
	height := y1 - y0 + 1
	xMin, xMax, ok := mjOCRScanInkExtent(img, region, y0, y1)
	if !ok {
		return 0, 0, fmt.Errorf("mahjong OCR: %s: empty score row", region.Position)
	}

	// First find the digit grid at the nominal italic shear, then measure the
	// residual shear of this row at that grid and re-fit the grid.
	initial, err := mjOCRScanRowAtShear(img, y0, height, xMin, xMax, mjOCRScanDefaultShear)
	if err != nil {
		return 0, 0, fmt.Errorf("mahjong OCR: %s: %w", region.Position, err)
	}
	shear := mjOCRScanBestShear(img, y0, height, initial.x0, initial.pitch, mjOCRScanDefaultShear)
	res, err := mjOCRScanRowAtShear(img, y0, height, xMin, xMax, shear)
	if err != nil {
		return 0, 0, fmt.Errorf("mahjong OCR: %s: %w", region.Position, err)
	}

	value := 0
	minConf := 1.0
	for k := 0; k < 5; k++ {
		d := res.digits[k]
		score := res.scores[k]
		margin := res.margins[k]
		if score < mjOCRScanMinMatchScore || margin < mjOCRScanMinMatchMargin {
			return 0, 0, fmt.Errorf("mahjong OCR: %s digit %d: low confidence (score %.2f, margin %.2f) for digit %d", region.Position, k+1, score, margin, d)
		}
		conf := mjOCRScanConfidence(score, margin)
		if conf < mjOCRMinDigitConfidence {
			return 0, 0, fmt.Errorf("mahjong OCR: %s digit %d: low confidence (%.2f) for digit %d", region.Position, k+1, conf, d)
		}
		value = value*10 + d
		if conf < minConf {
			minConf = conf
		}
	}
	return value, math.Round(minConf*1000) / 1000, nil
}

func mjOCRScanRegionThreshold(c *mjOCRGray, region mjOCRScanRegion) int {
	var hist [256]int
	total := 0
	for y := region.Y0; y < region.Y1; y++ {
		row := c.Pix[y*c.W+region.X0 : y*c.W+region.X1]
		for _, v := range row {
			hist[v]++
			total++
		}
	}
	return mjOCROtsuThreshold(hist[:], total)
}

func mjOCRScanGlobalThreshold(c *mjOCRGray) int {
	var hist [256]int
	for _, v := range c.Pix {
		hist[v]++
	}
	return mjOCROtsuThreshold(hist[:], len(c.Pix))
}

func mjOCRScanFindRowBand(img *mjOCRScanImage, region mjOCRScanRegion) (int, int, bool) {
	counts := make([]int, region.Y1-region.Y0)
	for y := region.Y0; y < region.Y1; y++ {
		cnt := 0
		for x := region.X0; x < region.X1; x++ {
			if img.mask[y*img.W+x] > 0.5 {
				cnt++
			}
		}
		counts[y-region.Y0] = cnt
	}
	type band struct{ y0, y1 int }
	const minInk = 4
	var bands []band
	in := false
	start := 0
	for i := 0; i <= len(counts); i++ {
		on := i < len(counts) && counts[i] >= minInk
		if on && !in {
			start = i
			in = true
		}
		if !on && in {
			bands = append(bands, band{region.Y0 + start, region.Y0 + i - 1})
			in = false
		}
	}
	var merged []band
	for _, b := range bands {
		if len(merged) > 0 && b.y0-merged[len(merged)-1].y1 <= 2 {
			merged[len(merged)-1].y1 = b.y1
		} else {
			merged = append(merged, b)
		}
	}
	minHeight := mjOCRScanMinBandSmall
	if region.Position == "bottom" {
		minHeight = mjOCRScanMinBandBottom
	}
	best := band{y0: -1, y1: -1}
	for _, b := range merged {
		if b.y1-b.y0+1 < minHeight {
			continue
		}
		if b.y1-b.y0 > best.y1-best.y0 {
			best = b
		}
	}
	if best.y0 < 0 {
		return 0, 0, false
	}
	return best.y0, best.y1, true
}

func mjOCRScanInkExtent(img *mjOCRScanImage, region mjOCRScanRegion, y0, y1 int) (int, int, bool) {
	mn, mx := region.X1, region.X0-1
	for y := y0; y <= y1; y++ {
		for x := region.X0; x < region.X1; x++ {
			if img.mask[y*img.W+x] > 0.5 {
				if x < mn {
					mn = x
				}
				if x > mx {
					mx = x
				}
			}
		}
	}
	if mx < mn {
		return 0, 0, false
	}
	return mn, mx, true
}

func mjOCRScanBilinear(mask []float64, w, h int, x, y float64) float64 {
	if x < 0 {
		x = 0
	}
	if x > float64(w-1) {
		x = float64(w - 1)
	}
	if y < 0 {
		y = 0
	}
	if y > float64(h-1) {
		y = float64(h - 1)
	}
	x0, y0 := int(x), int(y)
	x1, y1 := x0+1, y0+1
	if x1 >= w {
		x1 = w - 1
	}
	if y1 >= h {
		y1 = h - 1
	}
	wx, wy := x-float64(x0), y-float64(y0)
	return mask[y0*w+x0]*(1-wx)*(1-wy) +
		mask[y0*w+x1]*wx*(1-wy) +
		mask[y1*w+x0]*(1-wx)*wy +
		mask[y1*w+x1]*wx*wy
}

// mjOCRScanSegments samples the seven segment windows in a sheared digit
// frame. cx is the frame centre at mid-height, yTop/height describe the full
// digit box.
func mjOCRScanSegments(img *mjOCRScanImage, cx, yTop, height, shear float64) [7]float64 {
	var segs [7]float64
	frameW := mjOCRFrameAspect * height
	for i, b := range mjOCRSegmentBoxes {
		ink := 0.0
		for jj := 0; jj < mjOCRScanSampleV; jj++ {
			v := b.V0 + (float64(jj)+0.5)/mjOCRScanSampleV*(b.V1-b.V0)
			y := yTop + v*height
			for ii := 0; ii < mjOCRScanSampleU; ii++ {
				u := b.U0 + (float64(ii)+0.5)/mjOCRScanSampleU*(b.U1-b.U0)
				x := cx + (u-0.5)*frameW - shear*height*(v-0.5)
				ink += mjOCRScanBilinear(img.mask, img.W, img.H, x, y)
			}
		}
		segs[i] = ink / float64(mjOCRScanSampleU*mjOCRScanSampleV)
	}
	return segs
}

// mjOCRScanPatternScore rewards ink in the digit's on-segments and punishes
// ink in its off-segments. Unlike the strict seven-segment classifier it
// keeps a continuous score so slightly blurred, clipped or skewed photos still
// produce a useful ranking and a confidence margin.
func mjOCRScanPatternScore(segs [7]float64, pat string) float64 {
	on, off := 0.0, 0.0
	non, noff := 0, 0
	for i := 0; i < 7; i++ {
		ch := byte('a' + i)
		isOn := false
		for j := 0; j < len(pat); j++ {
			if pat[j] == ch {
				isOn = true
				break
			}
		}
		if isOn {
			on += segs[i]
			non++
		} else {
			off += segs[i]
			noff++
		}
	}
	if non == 0 {
		return 0
	}
	onAvg := on / float64(non)
	if noff == 0 {
		return onAvg
	}
	return onAvg - off/float64(noff)
}

func mjOCRScanConfidence(score, margin float64) float64 {
	scoreFactor := (score - 0.25) / 0.55
	marginFactor := (margin - 0.02) / 0.10
	if scoreFactor < 0 {
		scoreFactor = 0
	} else if scoreFactor > 1 {
		scoreFactor = 1
	}
	if marginFactor < 0 {
		marginFactor = 0
	} else if marginFactor > 1 {
		marginFactor = 1
	}
	quality := scoreFactor
	if marginFactor < quality {
		quality = marginFactor
	}
	conf := 0.55 + 0.43*quality
	if conf > mjOCRConfidenceCap {
		conf = mjOCRConfidenceCap
	}
	return conf
}

func mjOCRScanRowAtShear(img *mjOCRScanImage, yTop, height, xMin, xMax int, shear float64) (mjOCRScanRowResult, error) {
	var out mjOCRScanRowResult
	step := math.Max(0.5, 0.004*float64(height))
	cxMin := float64(xMin) - 0.3*float64(height)
	cxMax := float64(xMax) + 0.3*float64(height)
	n := int(math.Ceil((cxMax-cxMin)/step)) + 1
	if n < 2 {
		return out, errors.New("empty scan range")
	}
	scores := make([][10]float64, n)
	bestScore := make([]float64, n)
	for i := 0; i < n; i++ {
		cx := cxMin + float64(i)*step
		segs := mjOCRScanSegments(img, cx, float64(yTop), float64(height), shear)
		best := -1e9
		for d := 0; d < 10; d++ {
			s := mjOCRScanPatternScore(segs, mjOCRDigitPatterns[d])
			scores[i][d] = s
			if s > best {
				best = s
			}
		}
		bestScore[i] = best
	}

	// The five digits of a row share one pitch and one starting centre.
	// Search that grid jointly: a wrong pitch would still let a single digit
	// match, but not all five at once.
	bestTotal := -1e18
	bestX0, bestPitch := 0.0, 0.0
	pitchMin := 0.55 * float64(height)
	pitchMax := 0.85 * float64(height)
	pitchStep := 0.004 * float64(height)
	for p := pitchMin; p <= pitchMax+1e-9; p += pitchStep {
		for x := cxMin; x <= cxMax+1e-9; x += step {
			total := 0.0
			ok := true
			for k := 0; k < 5; k++ {
				idx := int(math.Round((x + float64(k)*p - cxMin) / step))
				if idx < 0 || idx >= n {
					ok = false
					break
				}
				if k >= 3 {
					// Riichi scores are always multiples of 100, so the last
					// two digits are known zeros; using that keeps clipped or
					// noisy trailing digits from derailing the grid.
					total += scores[idx][0]
				} else {
					total += bestScore[idx]
				}
			}
			if ok && total > bestTotal {
				bestTotal = total
				bestX0 = x
				bestPitch = p
			}
		}
	}
	if bestTotal < -1e17 {
		return out, errors.New("no digit grid fits the score row")
	}
	out.x0, out.pitch, out.total = bestX0, bestPitch, bestTotal

	for k := 0; k < 5; k++ {
		cx0 := bestX0 + float64(k)*bestPitch
		var perDigit [10]float64
		for d := range perDigit {
			perDigit[d] = -1e9
		}
		for off := -4; off <= 4; off++ {
			idx := int(math.Round((cx0 + float64(off)*step - cxMin) / step))
			if idx < 0 || idx >= n {
				continue
			}
			for d := 0; d < 10; d++ {
				if scores[idx][d] > perDigit[d] {
					perDigit[d] = scores[idx][d]
				}
			}
		}
		if k >= 3 {
			out.digits[k] = 0
			out.scores[k] = perDigit[0]
			second := -1e9
			for d := 1; d < 10; d++ {
				if perDigit[d] > second {
					second = perDigit[d]
				}
			}
			out.margins[k] = perDigit[0] - second
		} else {
			bd, bs, second := 0, -1e9, -1e9
			for d := 0; d < 10; d++ {
				if perDigit[d] > bs {
					second = bs
					bs = perDigit[d]
					bd = d
				} else if perDigit[d] > second {
					second = perDigit[d]
				}
			}
			out.digits[k] = bd
			out.scores[k] = bs
			out.margins[k] = bs - second
		}
	}
	return out, nil
}

// mjOCRScanBestShear measures the residual italic shear of one row. The LCD
// font is italic, but a hand-held photo rectified through the LCD quad can
// leave extra shear; searching it raises the match quality substantially on
// steep-angle photos.
func mjOCRScanBestShear(img *mjOCRScanImage, yTop, height int, x0, pitch, initial float64) float64 {
	eval := func(shear float64) float64 {
		total := 0.0
		for k := 0; k < 5; k++ {
			cx := x0 + float64(k)*pitch
			segs := mjOCRScanSegments(img, cx, float64(yTop), float64(height), shear)
			if k >= 3 {
				total += mjOCRScanPatternScore(segs, mjOCRDigitPatterns[0])
			} else {
				best := -1e9
				for d := 0; d < 10; d++ {
					if s := mjOCRScanPatternScore(segs, mjOCRDigitPatterns[d]); s > best {
						best = s
					}
				}
				total += best
			}
		}
		return total
	}
	bestShear, bestScore := initial, eval(initial)
	for sh := mjOCRScanShearMin; sh <= mjOCRScanShearMax+1e-9; sh += mjOCRScanShearCoarse {
		if s := eval(sh); s > bestScore {
			bestScore, bestShear = s, sh
		}
	}
	center := bestShear
	lo := math.Max(mjOCRScanShearMin, center-mjOCRScanShearCoarse)
	hi := math.Min(mjOCRScanShearMax, center+mjOCRScanShearCoarse)
	for sh := lo; sh <= hi+1e-9; sh += mjOCRScanShearFine {
		if s := eval(sh); s > bestScore {
			bestScore, bestShear = s, sh
		}
	}
	return bestShear
}
