// pack draws the icons of the programs that can be downloaded, and puts them where each system wants them. build.sh runs it.
//
//	go run . windows <name> <folder>    writes files that go build takes into the .exe
//	go run . mac <name> <file.icns>
//	go run . png <name> <file.png>
package main

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
)

type program struct {
	name string
	draw func(x, y float64) color.NRGBA // The colour at a place, from 0 to 32 each way.
}

var (
	none  = color.NRGBA{}
	white = color.NRGBA{255, 255, 255, 255}
)

var programs = []program{
	{"Small talk", func(x, y float64) color.NRGBA {
		switch wine := (color.NRGBA{0xa4, 0x26, 0x5c, 255}); {
		case line(x, y, 10, 11, 22, 11, 1.25) || line(x, y, 10, 16.4, 18, 16.4, 1.25):
			return white
		case box(x, y, 2.5, 3.5, 29.5, 23.5, 6.5) || corner(x, y, 8, 22, 16.5, 22, 8, 30):
			return wine
		}
		return none
	}},
	{"Sum up", func(x, y float64) color.NRGBA {
		switch blue := (color.NRGBA{0x2a, 0x5d, 0x9c, 255}); {
		case line(x, y, 11, 9.5, 21, 9.5, 1.1) || line(x, y, 11, 14, 21, 14, 1.1):
			return color.NRGBA{0xb9, 0xd0, 0xea, 255}
		case line(x, y, 11, 21.5, 21, 21.5, 1.9):
			return white
		case box(x, y, 5, 2, 27, 30, 4.5):
			return blue
		}
		return none
	}},
}

func box(x, y, x0, y0, x1, y1, r float64) bool {
	dx, dy := math.Max(math.Max(x0+r-x, x-(x1-r)), 0), math.Max(math.Max(y0+r-y, y-(y1-r)), 0)
	return math.Hypot(dx, dy) <= r
}

func line(x, y, x0, y0, x1, y1, r float64) bool {
	t := math.Max(0, math.Min(1, ((x-x0)*(x1-x0)+(y-y0)*(y1-y0))/((x1-x0)*(x1-x0)+(y1-y0)*(y1-y0))))
	return math.Hypot(x-x0-t*(x1-x0), y-y0-t*(y1-y0)) <= r
}

func corner(x, y, ax, ay, bx, by, cx, cy float64) bool {
	side := func(px, py, qx, qy float64) bool { return (qx-px)*(y-py)-(qy-py)*(x-px) >= 0 }
	return side(ax, ay, bx, by) && side(bx, by, cx, cy) && side(cx, cy, ax, ay)
}

func icon(p program, size int) []byte {
	const fine = 8 // Each dot is the mean of 8 by 8.
	m := image.NewNRGBA(image.Rect(0, 0, size, size))
	for j := range size {
		for i := range size {
			var r, g, b, a float64
			for k := range fine * fine {
				c := p.draw((float64(i)+(float64(k%fine)+.5)/fine)*32/float64(size), (float64(j)+(float64(k/fine)+.5)/fine)*32/float64(size))
				r, g, b, a = r+float64(c.R)*float64(c.A), g+float64(c.G)*float64(c.A), b+float64(c.B)*float64(c.A), a+float64(c.A)
			}
			if a > 0 {
				m.SetNRGBA(i, j, color.NRGBA{uint8(r/a + .5), uint8(g/a + .5), uint8(b/a + .5), uint8(a/fine/fine + .5)})
			}
		}
	}
	var out bytes.Buffer
	_ = png.Encode(&out, m)
	return out.Bytes()
}

func mac(p program, to string) error {
	var all bytes.Buffer
	for _, one := range []struct {
		kind string
		size int
	}{{"ic11", 32}, {"ic12", 64}, {"ic07", 128}, {"ic08", 256}, {"ic13", 256}, {"ic09", 512}, {"ic14", 512}, {"ic10", 1024}} {
		b := icon(p, one.size)
		all.WriteString(one.kind)
		_ = binary.Write(&all, binary.BigEndian, uint32(len(b)+8))
		all.Write(b)
	}
	return os.WriteFile(to, append(binary.BigEndian.AppendUint32([]byte("icns"), uint32(all.Len()+8)), all.Bytes()...), 0o644)
}

func main() {
	err := fmt.Errorf("use: go run . windows|mac|png <name> <where>")
	if len(os.Args) == 4 {
		for _, p := range programs {
			if p.name == os.Args[2] {
				switch os.Args[1] {
				case "windows":
					err = windows(p, os.Args[3])
				case "mac":
					err = mac(p, os.Args[3])
				case "png":
					err = os.WriteFile(os.Args[3], icon(p, 256), 0o644)
				}
			}
		}
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "pack:", err)
		os.Exit(1)
	}
}
