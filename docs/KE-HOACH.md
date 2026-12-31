# Thiết kế và số đo

Cập nhật 31/12/2026. Chỉ nhắm tới GNOME Shell 46 trên Ubuntu 24.04, Wayland. Mọi số đều đo trên một máy: Ryzen 5 4500U, RAM 16 GB, màn hình 2560×1440 và 1920×1080, 60 Hz, cỡ chữ 125%.

## 1. Yêu cầu

- Đẹp và mượt như Smooth trên Windows, có chỉ số máy theo thời gian thực.
- Nhẹ là ưu tiên số một: CPU, GPU, VRAM, RAM, pin, đĩa. Không gây khựng khi đăng nhập hay khi dùng.
- Chạy hoàn toàn trên máy, không gửi dữ liệu ra ngoài.
- Bật/tắt nhanh, có hiệu ứng. Tự chạy khi đăng nhập, tự tắt khi dùng pin.
- Không nâng cấp Ubuntu. Mọi thứ phải đạt trong phiên cách ly trước khi cài.
- Thanh trên của GNOME giữ nguyên. Không làm lại thứ GNOME đã có.
- Cửa sổ dùng hết màn hình dưới thanh trên; thanh tự trượt xuống và lên.
- Biểu tượng to; giới hạn của Claude nằm cạnh chỉ số máy.

## 2. Kiến trúc

Một GNOME Shell extension duy nhất, viết bằng GJS. Không có tiến trình nền, không có dịch vụ riêng. Mutter không hỗ trợ layer-shell nên thanh không thể là ứng dụng riêng.

```
glassbar@local/
├─ extension.js   công tắc, nguồn điện, đăng nhập; phần duy nhất luôn chạy
├─ original.js    giấu dock của Ubuntu, trả lại khi không có thanh
├─ bar.js         ba cụm kính, dựng theo từng bước nhỏ
├─ media.js       cụm nhạc
├─ glass.js       bản sao mờ của hình nền và shader kính
├─ panelButton.js nút chỉ số máy và khung bảng
├─ performance.js bảng hiệu năng
├─ settings.js    phần cài đặt trong bảng
├─ switcher.js    Alt+Tab với ảnh xem trước lớn
├─ limit.js       giới hạn của Claude, đọc từ một tệp trên máy
├─ claude/        phần bổ trợ cho Claude Code, ghi ra tệp đó
├─ sensors.js     đọc /proc và /sys, quét tiến trình
├─ drawing.js     thẻ vẽ bằng Cairo, giữ sẵn hình
├─ sources.js     bộ hẹn giờ có tên, dọn sạch bằng một lệnh
└─ widgets.js     nhãn, khung, nút dùng chung
```

Cách tiết kiệm:

- Chỉ đọc chỉ số khi nó đang hiện. Có cửa sổ toàn màn hình thì ẩn và ngừng cập nhật.
- Bảng chỉ được dựng khi mở, gỡ sau khi đóng 30 giây.
- Dùng lại đối tượng của GNOME cho nhạc, menu ứng dụng và danh sách ứng dụng, không mở kết nối thứ hai.
- Khi tắt thì gỡ hết phần tử và bộ hẹn giờ, không ẩn tạm.

## 3. Hành vi

Thanh chỉ tồn tại khi đủ ba điều kiện: công tắc đang bật, đang cắm sạc, đã đăng nhập xong.

| Sự kiện | Kết quả |
|---|---|
| Rút sạc | Mờ dần rồi gỡ hẳn; không bật tay được khi dùng pin |
| Cắm sạc lại | Đợi 2–3 giây cho ổn định rồi hiện lại |
| Tắt bằng tay | Giữ trạng thái tắt, kể cả khi cắm sạc lại hoặc khởi động lại |
| Đăng nhập khi dùng pin | Không dựng gì |
| Khoá màn hình | GNOME tự tắt extension, mở khoá thì bật lại |
| Đổi màn hình chính | Thanh, bảng và Alt+Tab đi theo; extension không tự sửa cấu hình màn hình |

Nguồn điện lấy từ thuộc tính `OnBattery` của UPower qua tín hiệu D-Bus, không hỏi vòng. Không dùng trạng thái pin: máy đang cắm điện vẫn có thể báo "không sạc".

| Thao tác trên thanh | Kết quả |
|---|---|
| Bấm nút Start | Danh sách ứng dụng của GNOME, bấm lần nữa để đóng |
| Bấm ứng dụng | Mở; đang chạy thì đưa cửa sổ dùng gần nhất lên |
| Bấm ứng dụng đang dùng | Một cửa sổ: thu nhỏ. Nhiều cửa sổ: hiện danh sách để chọn |
| Chuột phải, chuột giữa | Menu của GNOME; mở cửa sổ mới |
| Kéo biểu tượng | Đổi thứ tự; kéo từ danh sách ứng dụng vào để ghim |
| Lăn chuột | Đổi không gian làm việc |
| Bấm tên bài, đưa chuột vào cụm nhạc | Mở trình phát; hiện nút lùi, dừng, tới |
| Bấm chỉ số máy | Bảng hiệu năng; răng cưa trong bảng mở cài đặt |
| Đẩy chuột xuống mép dưới | Gọi thanh lên khi nó đang nhường chỗ cho cửa sổ |

| Cài đặt | Mặc định |
|---|---|
| Thay dock | Bật. Tắt đi thì dock trở lại và chỉ số máy nằm ở góc trái thanh trên |
| Tự hạ xuống khi có cửa sổ che | Bật. Tắt đi thì thanh luôn hiện và cửa sổ dừng phía trên nó |
| Cỡ biểu tượng | 56 px (36, 44, 48, 56, 64) |
| Kính | Trong (Đậm, Vừa, Trong) |
| Alt+Tab với ảnh lớn | Bật |

**Alt+Tab** theo phím, thứ tự và phạm vi của GNOME; thêm ↑ ↓ để đổi hàng, W hoặc chuột giữa để đóng cửa sổ. Ảnh vẽ thẳng từ cửa sổ, 30 cửa sổ vẫn vừa màn hình.

**Dock** chỉ bị ẩn trong bộ nhớ: không đổi cài đặt, không tắt extension nào. Đã thử chạy cùng Ubuntu Dock, DING, AppIndicators, Tiling Assistant và Clipboard Indicator.

**Không có trên thanh:** số thông báo chưa đọc, ổ đĩa, thùng rác, thời tiết (cần mạng).

## 4. Tính chỗ

Cho màn hình 1.920 px, chữ 125%, 12 biểu tượng; giới hạn là 1.888 px (chừa 32 px):

| Phần | Bề rộng |
|---|---:|
| 12 biểu tượng: 12 × (56 + 10) + 14 | 806 px |
| Cụm nhạc, đủ tên bài và nút | 248 px |
| Chỉ số máy và hai giới hạn Claude (đo) | 740 px |
| Hai khe giữa ba cụm | 16 px |
| Cộng | 1.810 px |

Thêm ứng dụng thì cụm nhạc co trước: 15 biểu tượng thì chỉ còn ảnh bìa, cộng 1.842 px. Sau đó biểu tượng mới nhỏ dần từng 4 px. Chữ ngừng to thêm sau mức 48 px.

## 5. Kính

Smooth có một kiểu nền là "hình nền, làm mờ một lần" ([glass.rs](https://github.com/fursonek/smooth/blob/main/crates/compose/src/glass.rs)); bản này theo cùng nguyên tắc. Kính luôn cho thấy hình nền, kể cả khi được gọi lên trên một cửa sổ.

- Hình nền được thu còn cạnh dài 96 điểm ảnh rồi phóng mượt ×4, tổng cộng khoảng 250 KB.
- Một shader vẽ bo góc, bẻ cong ảnh ở mép, viền sáng, ánh sáng từ trên và hạt mịn. Thứ tự lớp theo công thức [Acrylic](https://learn.microsoft.com/windows/uwp/style/acrylic) của Microsoft.
- Chỗ hình nền sáng thì kính tối hơn. Ở mức Trong, chữ trắng trên hình nền trắng đo được tương phản 9:1, tính ra thấp nhất 5:1. Nhãn xám nhỏ thấp nhất khoảng 3,3:1.

**Đã loại: làm mờ trực tiếp màn hình** (`Shell.BlurEffect` kiểu BACKGROUND). Khi có video bên dưới, nó tốn khoảng 50% một nhân CPU và thêm 3,2 ± 0,3 W.

Chỉ lấy ý tưởng và thông số từ Smooth, không chép mã: phần lõi của Smooth là GPL-3.0, và khoảng 73% mã gắn với Windows.

## 6. Giới hạn của Claude

Claude Code phát sự kiện `session.measure` sau mỗi lượt và mỗi khi giới hạn nhích 1%. Phần bổ trợ `glassbar@local/claude/` nhận sự kiện đó và ghi phần trăm cùng giờ làm mới vào `~/.local/state/glassbar/claude.json`. Thanh theo dõi tệp này.

- Mỗi giới hạn (5 giờ, 7 ngày) một hàng: vạch, phần trăm, giờ làm mới. Từ 80% vạch chuyển màu cam; hết hạn thì về 0%. Chưa có số thì ẩn.
- Nhiều phiên chạy cùng lúc: trong một cửa sổ thời gian, số chỉ được tăng, nên phiên cũ không kéo số lùi lại.
- Số chỉ đổi khi Claude Code trên máy này trả lời. Dùng Claude trên web hay điện thoại thì phải đợi tới lượt kế tiếp.
- Phiên Claude mở từ trước khi cài phải chạy `/reload-plugins`.
- Đã đối chiếu với thẻ mức dùng trong ứng dụng Claude: khớp.
- Không gọi API lấy số, vì cách đó cần khoá đăng nhập và kết nối mạng.

## 7. Bảng hiệu năng

| Nội dung | Nhịp cập nhật |
|---|---|
| Trên thanh: CPU, RAM, nhiệt độ CPU | 2 giây |
| CPU, GPU, biểu đồ 60 giây, từng nhân, RAM, swap, VRAM, GTT, mạng, đĩa, công suất chip | 1 giây |
| Bốn chương trình dùng nhiều CPU và RAM nhất | 3 giây |
| Pin, nhiệt độ SSD, quạt | 30 giây |

Phần trăm CPU là của cả máy. RAM là `MemTotal − MemAvailable`. RAM theo chương trình cộng mọi tiến trình cùng tên, bỏ phần dùng chung.

| Đối chiếu (`tools/test/sensors-check.js`) | Extension | Công cụ khác |
|---|---:|---:|
| CPU khi có tải | 36,8% | `vmstat` 37% |
| Hai vòng lặp bận, tìm theo tên | 33,3% | lý thuyết 33,3% |
| Ghi đĩa | 200 MiB | tệp 200 MiB |
| RAM, swap | khớp | `free` |

## 8. Số đo

### Tài nguyên (`run.sh cost`)

CPU tính theo phần trăm của một nhân, ± sai số chuẩn:

| Trạng thái | CPU | RAM thêm | Bộ nhớ GPU thêm |
|---|---:|---:|---:|
| Không có extension | 0,34 ± 0,09% | – | – |
| Tắt | 0,36 ± 0,16% | trong mức nhiễu | 0 sau khi dọn rác |
| Có thanh, bảng đóng | 0,55 ± 0,10% | dưới 1 MB | 12 MiB |
| Đang phát nhạc, sóng nhạc chạy | 1,78 ± 0,27% | dưới 3 MB | 12 MiB |
| Mở bảng hiệu năng | 2,48 ± 0,21% | 4–11 MB | 20 MiB |
| Video 60 hình/giây, không có thanh | 4,64 ± 0,27% | – | – |
| Video đó nằm bên dưới thanh | 8,33 ± 0,16% | trong mức nhiễu | 12 MiB |

- Video nằm dưới thanh chỉ xảy ra khi thanh được gọi lên trên cửa sổ, hoặc khi tắt chế độ tự trượt.
- Sóng nhạc vẽ khoảng 8 hình/giây; dừng khi tạm dừng nhạc và khi có cửa sổ toàn màn hình.
- Bật rồi tắt thì còn 6–12 MiB bộ nhớ GPU chờ JavaScript dọn rác, có thể hơn một phút khi máy để yên. Dọn xong thì bằng mức của GNOME, nên không phải rò rỉ.

### Thời gian trên luồng chính (`run.sh speed`)

| Việc | Dài nhất |
|---|---:|
| Mỗi bước khi bật thanh | 5–9 ms |
| Mở lại bảng | 4–9 ms (trung vị 3 ms) |
| Mở bảng lần đầu sau đăng nhập | 11–13 ms (lịch của GNOME: 49–54 ms) |
| Đọc, vẽ, quét khi bảng mở | 6 ms |

### Pin (`run.sh energy`)

Rút sạc thật, máy để yên, độ sáng cao nhất, có màn hình ngoài. Công suất là dòng điện nhân điện áp của pin, mỗi trạng thái 4 lần × 45 giây xen kẽ. Phiên thật tự tắt thanh khi dùng pin, nên thanh chạy trong một phiên thử song song.

| Trạng thái | Cả máy | Chênh lệch |
|---|---:|---:|
| Không có thanh | 6,84 ± 0,06 W | – |
| Có thanh, để yên | 6,89 ± 0,01 W | +0,05 W |
| Có thanh, sóng nhạc chạy | 6,91 ± 0,01 W | +0,08 W |

Chênh lệch ngang mức sai số. Lấy số cao nhất còn hợp lý, 0,17 W, thì là 2,5% điện năng lúc để yên.

### Chạy bền 30 phút (`run.sh soak`)

Hai phiên đầu lặp cùng một chuỗi việc: mở bảng, lịch, Quick Settings, phóng to và dời cửa sổ, Alt+Tab, bật/tắt, rút/cắm sạc giả, nhạc, đổi màn hình.

| | Có thanh, 117 vòng | Không có thanh, 152 vòng | Có thanh, để yên |
|---|---:|---:|---:|
| RAM | 105,9 → 110,9 MB | 105,4 → 106,1 MB | 107,2 → 108,0 MB |
| Bộ nhớ GPU mỗi vòng | +12,6 MiB | +12,2 MiB | không tăng |
| Phần tử, bộ hẹn giờ, tệp mở còn sót | 0 | 0 | 0 |

- Bộ nhớ GPU tăng là do GNOME, chỉ khi đổi màn hình (mục 9).
- RAM tăng khoảng 30 KB mỗi vòng, theo số lần bật/tắt chứ không theo thời gian, và chậm dần. Phần này nằm ở nút chỉ số, chưa tìm ra đúng chỗ; quá nhỏ để sửa.

### Ngân sách

Mức tăng tối đa so với không có extension. Vượt mức thì sửa trước khi làm tiếp.

| Chỉ số | Khi bật | Khi tắt hoặc dùng pin |
|---|---:|---:|
| CPU khi nghỉ | +0,3% một nhân | 0 |
| CPU khi có video bên dưới | +5% | 0 |
| RAM | +40 MB | +2 MB |
| Bộ nhớ GPU | +30 MiB | 0, sau khi dọn rác |
| Đĩa | 1 MB | 1 MB |
| Bước dài nhất trên luồng chính | 10 ms | – |

Đĩa hiện dùng khoảng 110 KB. Còn vượt: lần mở bảng đầu tiên (11–13 ms), chỉ xảy ra một lần mỗi phiên.

## 9. Bộ nhớ GPU của GNOME

Trên APU của AMD, VRAM là một vùng cắt cố định từ RAM. Vùng đó đầy là bình thường: phần còn lại nằm ở GTT, cũng là RAM.

Mutter 46.2 có lỗi rò bộ nhớ đồ hoạ ([LP #2143073](https://bugs.launchpad.net/ubuntu/+source/mutter/+bug/2143073)). Trong phiên thử, mỗi lần rút rồi cắm lại màn hình ngoài (màn hình ảo), GNOME giữ lại khoảng 75 MiB, kể cả khi không có extension này. Các thao tác khác không làm tăng. Xem bằng `tools/gpumem.py`; đăng xuất rồi đăng nhập lại để giải phóng.

Hình nền lớn cũng tốn: bản 4K tốn hơn bản 2560×1440 khoảng 65 MiB.

## 10. Đã thử rồi bỏ

| Phần | Lý do |
|---|---|
| Trang chính, Start riêng, tìm kiếm, hẹn giờ | Chạy đúng nhưng không hơn những gì Ubuntu đã có |
| Dời đồng hồ và khay xuống thanh dưới | Dùng thử thấy để ở thanh trên hợp lý hơn |
| Giữ chỗ riêng cho thanh | Cửa sổ không dùng hết màn hình; nay là tuỳ chọn |
| Dịch vụ viết bằng Rust | Bộ công cụ biên dịch khoảng 860 MB, còn GJS đọc 16 chỉ số chỉ mất 0,2 ms |
| Ô "Power mode" | Máy đích dùng TLP, không có power-profiles-daemon |
| Tìm tệp bằng Tracker | Mất 0,4–1,6 giây mỗi lần tìm theo tên |

## 11. Bài học

- Cú bấm chỉ mở khung, nội dung dựng ở các nhịp sau.
- Không đặt `min_height`/`min_width` của Clutter: lớn hơn kích thước tự nhiên là cả GNOME Shell dừng.
- `connectObject()` của GNOME 46 giữ mãi menu của nút đã gỡ. Với menu phải dùng `connect()` và tự ngắt.
- GNOME yêu cầu vẽ lại 4–5 lần mỗi khi mở menu. Mỗi thẻ giữ sẵn hình và chỉ vẽ lại khi số liệu đổi; hình Cairo phải giải phóng bằng tay.
- Đọc pin, SSD và quạt mất 1–7 ms vì phải hỏi vi điều khiển, nên làm ngoài luồng chính. Đọc liên tục sẽ trúng bộ đệm và cho số đẹp giả.
- Chiều cao của widget chưa đúng cho tới khi biểu tượng có kiểu dáng: neo thanh vào mép dưới.
- Vị trí hình nền trong kính tính từ chỗ đứng cuối cùng, không phải lúc đang trượt.
- Hiệu ứng Clutter vẽ vào texture lớn hơn widget 3 px (2 trước, 1 sau).
- Hai rào chặn chuột cùng chỗ thì chỉ một rào nhận được cú đẩy: rào của thanh đặt cao hơn mép màn hình 1 px.
- Cửa sổ của DING phủ kín màn hình: bỏ qua cửa sổ có `skip_taskbar`.
- Khi một extension tắt, GNOME khởi động lại các extension đứng sau nó.
- Nếu thêm ô nhập: Unikey giữ từ đang gõ ở dạng chữ tạm, phải đọc `clutter_text.get_layout().get_text()` và nghe `IM_PREEDIT`.

## 12. Bảo mật

- Không import thư viện mạng, không chạy tiến trình con; `run.sh` báo lỗi nếu vi phạm.
- Ảnh bìa nhạc chỉ nhận `file://`; bìa trên web được thay bằng biểu tượng của trình phát.
- Phần bổ trợ cho Claude Code chỉ đọc và ghi một tệp. Cài riêng bằng `--claude`, vì nó đổi cấu hình của Claude Code.
- Extension chạy trong gnome-shell nên không thể chặn mạng ở mức kernel. Bảo đảm đến từ mã ngắn, đọc được.
- Chỉ cài vào thư mục người dùng, không sửa tệp hệ thống.

## 13. Công cụ

| Lệnh | Việc |
|---|---|
| `tools/install.sh` | Cài; `--claude` thêm phần báo giới hạn, `--remove` để gỡ |
| `tools/test/run.sh` | Mọi bài thử trong phiên cách ly, khoảng 4 phút |
| `tools/test/run.sh cost` | Tài nguyên theo từng trạng thái, khoảng 9 phút |
| `tools/test/run.sh soak` | Chạy bền 30 phút |
| `tools/test/run.sh energy` | Đợi rút sạc rồi đo từ pin, khoảng 16 phút |
| `tools/test/run.sh photos` | Chụp lại ảnh trong `docs/images` với hình nền và số liệu mẫu |
| `tools/live.py [phút] [giây]` | Theo dõi gnome-shell của phiên thật, chỉ đọc |
| `tools/gpumem.py` | Bộ nhớ GPU theo từng tiến trình, chỉ đọc |
| `claude plugin test <thư mục>` | Thử phần bổ trợ, xem đầu tệp `tools/test/limit.test.ts` |

`tools/lifecycle-test/` là bản mẫu đầu tiên, giữ lại vì có bài đo công suất chip khi có video.

## 14. Chưa kiểm chứng

- Độ mượt trên màn hình thật: phiên thử không có màn hình nên chỉ đo được thời gian từng bước.
- Rút/cắm màn hình ngoài và khoá/mở màn hình trên máy thật.
- Điện năng khi có video dưới thanh, đo từ pin.
- Máy khác ngoài máy đích.

## 15. Nguồn

- Smooth: <https://github.com/fursonek/smooth>, Smooth Pro: <https://github.com/MMETehrani/smooth-pro>
- Bộ nhớ GPU theo tiến trình: <https://docs.kernel.org/gpu/drm-usage-stats.html>
- GTT: <https://docs.kernel.org/gpu/amdgpu/amdgpu-glossary.html>
- Hình nền và VRAM của gnome-shell: <https://github.com/nokichan/immich-gnome-wallpaper/pull/15>
- Lỗi rò bộ nhớ của Mutter: <https://bugs.launchpad.net/ubuntu/+source/mutter/+bug/2143073>
- `OnBattery`: <https://upower.freedesktop.org/docs/UPower.html>
- Quick Settings: <https://gjs.guide/extensions/topics/quick-settings.html>
- Quy tắc bật/tắt extension: <https://gjs.guide/extensions/review-guidelines/review-guidelines.html>
- Dòng trạng thái của Claude Code: <https://code.claude.com/docs/en/statusline>
- Kính Acrylic: <https://learn.microsoft.com/windows/uwp/style/acrylic>
