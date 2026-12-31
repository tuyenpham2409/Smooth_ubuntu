# Smooth_ubuntu

GNOME Shell extension kiểu [Smooth](https://github.com/fursonek/smooth) cho **một máy cụ thể**: đẹp, mượt, nhẹ, chạy hoàn toàn trên máy, kèm theo dõi hiệu năng thời gian thực.

Thiết kế, số đo và nguồn: [docs/KE-HOACH.md](docs/KE-HOACH.md). Cập nhật tệp đó khi quyết định hoặc số đo thay đổi; tệp này chỉ giữ phần cần biết ở mọi phiên.

## Yêu cầu của người dùng

- Trả lời bằng **tiếng Việt**, ngắn gọn. Nghiên cứu bằng nguồn **tiếng Anh**, có dẫn nguồn.
- Khi người dùng yêu cầu xác nhận trước, hãy trả lời ngắn các câu hỏi rồi mới làm việc chính.
- **Chỉ commit và push khi người dùng bảo.** Commit và PR chỉ mang tên người dùng, không thêm dòng đồng tác giả hay dòng ghi công cụ.
- **Repo công khai.** Không ghi email, tên thật, khoá, đường dẫn riêng, thói quen, mức dùng Claude, tình trạng pin hay danh sách tệp và chương trình trên máy. Ảnh trong README chụp bằng `run.sh photos` (hình nền và số liệu mẫu), không chụp màn hình thật.
- README ngắn gọn, đúng hiện trạng, có ảnh.
- **Không nâng cấp Ubuntu.** Chỉ nhắm tới Ubuntu 24.04, GNOME Shell 46, Wayland.
- Thử trong phiên cách ly và đạt hết **trước khi** cài vào phiên thật.
- Nhẹ là ưu tiên số một: VRAM, RAM, CPU, GPU, pin, đĩa; không gây khựng khi đăng nhập hoặc khi dùng.
- **Không gửi dữ liệu ra ngoài máy.** Không thời tiết, không Cast, không thư viện mạng; ảnh bìa nhạc chỉ nhận `file://`.
- Số liệu phải đo thật. Nói rõ điều gì chưa đo hoặc chưa kiểm chứng.

## Hành vi đã chốt

- **Thanh trên là của GNOME, giữ nguyên:** đồng hồ, khay biểu tượng, Quick Settings (đã thử dời xuống dưới rồi trả lên theo yêu cầu). Đừng dời hay chỉnh gì ở đó.
- **Thanh dưới có ba cụm kính:** ứng dụng; nhạc (chỉ khi có trình phát); chỉ số máy + giới hạn Claude. Chỉ dock của Ubuntu bị giấu.
- **Không làm lại thứ GNOME đã có.** Start riêng, Trang chính, tìm kiếm và hẹn giờ đã làm rồi bỏ vì không hơn Ubuntu gốc; đừng đưa trở lại. Danh sách ứng dụng là của GNOME, chỉ được gọi ra.
- Bấm chỉ số máy để mở bảng hiệu năng; răng cưa trong bảng mở cài đặt.
- Bật/tắt: công tắc trong bảng, nút Quick Settings, hoặc Super+G.
- **Dùng pin thì luôn tắt**, không bật tay được. Cắm sạc lại thì đợi 2 giây rồi hiện, trừ khi đã tắt bằng tay.
- Tự chạy khi đăng nhập. Đăng nhập khi dùng pin thì không dựng gì.
- Khi tắt: gỡ hết actor, bộ hẹn giờ và texture; không ẩn tạm. Dock trở về đúng chỗ.
- Chỉ hiện trên màn hình chính, đi theo khi màn hình chính đổi hoặc màn hình ngoài được cắm/rút. Extension không tự sửa cấu hình màn hình.
- **Cửa sổ phải tràn từ thanh trên tới mép dưới; thanh tự trượt xuống khi có cửa sổ che**, đẩy chuột xuống mép dưới thì trượt lên. Giữ chỗ riêng chỉ là tuỳ chọn.
- Biểu tượng mặc định 56 px (người dùng muốn to): 12 biểu tượng, nhạc đủ tên bài và giới hạn Claude vừa màn hình 1920 px (mục 4 của tài liệu). Chữ ngừng to thêm sau mức 48 px. Thiếu chỗ thì cụm nhạc co trước, tới khi chỉ còn ảnh bìa, rồi mới tới biểu tượng.
- Hai giới hạn của Claude, 5 giờ và 7 ngày: vạch, phần trăm, giờ làm mới, như thẻ trong ứng dụng Claude. Chưa có số thì ẩn. Bảng hiệu năng không lặp lại; chỉ khi thanh dưới bị tắt thì bảng mới có hai giới hạn này.
- Dock chỉ bị ẩn trong bộ nhớ (`original.js`): không đổi cài đặt, không tắt extension nào. Trong Overview thanh đáy vẫn hiện, dock vẫn ẩn.

## Máy đích

Ryzen 5 4500U, RAM 16 GB, VRAM 512 MiB cắt từ RAM. Màn hình trong 1920×1080, màn hình ngoài 2560×1440, đều 60 Hz.

- Nguồn điện do **TLP** quản lý, không có `power-profiles-daemon`: đừng làm ô "Power mode".
- Bộ gõ: ibus Unikey. Nếu thêm ô nhập thì phải thử gõ tiếng Việt (cách làm: mục 11 của tài liệu).
- Phải chạy chung được với clipboard-indicator, tiling-assistant, ding, ubuntu-appindicators, ubuntu-dock.

## Điều cần biết khi sửa mã

- Mutter không có layer-shell, nên thanh phải là extension, không thể là ứng dụng GTK/Rust riêng.
- Mã `core` của Smooth là GPL-3.0: chỉ lấy ý tưởng và thông số, không chép.
- **Không dùng `Shell.BlurEffect` kiểu BACKGROUND:** khi có video bên dưới, nó tốn khoảng 50% một nhân CPU và thêm 3,2 W. Dùng bản sao mờ của hình nền cùng shader trong `glass.js`.
- Nhiệt độ NVMe (7 ms), pin (2 ms) và quạt (1,3 ms) chỉ đọc khi bảng mở, ngoài luồng chính. Quét tiến trình (17 ms) chia bước dưới 4 ms. Đo cảm biến phải nghỉ 1–2 giây giữa các lần, nếu không sẽ trúng bộ đệm.
- Bảng vẽ bằng Cairo, mỗi thẻ một hình giữ sẵn: GNOME gọi vẽ lại 4–5 lần mỗi khi mở menu. Hình phải `finish()` bằng tay, nếu không sẽ rò RAM.
- Giới hạn của Claude: phần bổ trợ `glassbar@local/claude/` chạy trong Claude Code, nhận sự kiện `session.measure` và ghi `~/.local/state/glassbar/claude.json`; `limit.js` theo dõi tệp đó. **Không gọi API lấy số và không đọc khoá đăng nhập của Claude.** Cài nó là đổi cấu hình Claude của người dùng: hỏi trước.
- Dùng `OnBattery` của UPower, không dùng trạng thái pin: máy đang cắm điện vẫn có thể báo "không sạc".
- Nút chỉ số được đăng ký với `Main.panel` (GNOME quản lý menu của nó) rồi chuyển vào `bar.figures`. Hộp này phải tên `panel`, để theme tạo kiểu `#panel .panel-button`. Khi tắt, nút đi cùng thanh: gỡ nút trước rồi mới gỡ thanh.
- Texture của hiệu ứng Clutter lớn hơn widget 3 px (2 trước, 1 sau); shader phải trừ phần này.
- Vị trí của kính tính từ `allocation`, không từ `get_transformed_position()` (lúc đang trượt sẽ lệch). Clutter không xếp lại phần tử chỉ bị dời theo cha: gọi `settle()`.
- Cú bấm chỉ mở khung bảng, nội dung dựng ở các nhịp sau (`Sources.steps`). Huỷ nút phải gọi `menu.disconnectObject(Main.panel)`, nếu không GNOME 46 giữ nút mãi. Với menu cũng đừng dùng `connectObject()`: dùng `connect()` và tự ngắt.
- **Không đặt `min_height`/`min_width` của Clutter:** lớn hơn kích thước tự nhiên là GNOME Shell dừng hẳn. Dùng actor rỗng làm miếng đệm.
- Không dựa vào chiều cao đo lúc vừa dựng: biểu tượng chưa có cỡ thật. Neo vào mép dưới.
- Rào chuột của dock vẫn còn khi dock đã ẩn; rào của thanh phải cao hơn mép màn hình 1 px. Cửa sổ của DING phủ kín màn hình: bỏ qua cửa sổ có `skip_taskbar`.
- Thêm phần mới vào `_build()` của `extension.js` (mỗi bước một phần), đừng dựng thẳng trong `_sync()`.
- **Đừng xoá khoá cài đặt ngay trong bản bỏ nó:** phiên đang chạy mã cũ đọc tệp mới sau khi khoá/mở màn hình và hỏng (đã thử). Giữ khoá thêm một bản.
- Mutter 46.2 rò bộ nhớ GPU (LP #2143073): khoảng 75 MiB mỗi lần rút/cắm màn hình ngoài trong phiên thử, kể cả khi không có extension. Đừng tính phần này cho thanh; xem bằng `tools/gpumem.py`.

## Thử nghiệm

Sản phẩm nằm ở `glassbar@local/`. Sửa mã xong thì chạy `run.sh`, đạt hết mới cài. GNOME trên Wayland không nạp lại mã extension: phải đăng xuất/đăng nhập.

```bash
tools/test/run.sh                 # mọi bài trừ cost, soak, energy; khoảng 4 phút
tools/test/run.sh cost            # CPU, RAM, bộ nhớ GPU; để yên máy, khoảng 9 phút
tools/test/run.sh soak            # chạy bền 30 phút (GB_MINUTES để đổi)
tools/test/run.sh energy          # đợi rút sạc thật rồi đo từ pin, 16 phút; để yên máy
tools/test/run.sh photos          # chụp lại ảnh trong docs/images; cần python3-pil, python3-numpy
tools/test/run.sh battery         # một bài: panel|topbar|media|bar|switcher|battery|cycle|screens|coexist|noanim|speed
SHOTS=/thư/mục tools/test/run.sh panel   # kèm ảnh chụp để xem giao diện
tools/install.sh                  # cài; --remove để gỡ; --claude để cài cả phần báo giới hạn Claude
tools/gpumem.py                   # bộ nhớ GPU theo tiến trình, chỉ đọc
tools/live.py 5 30                # theo dõi gnome-shell của phiên thật, chỉ đọc
```

`speed`, `cost` và `energy` phải chạy một mình. `tools/lifecycle-test/` là bản mẫu cũ của thanh đáy, giữ lại vì có bài đo công suất chip `power`.

Những điều dễ sai:

- Headless "tua nhanh" hiệu ứng: 500 ms chạy xong trong khoảng 30 ms. Bám theo khung hình, đừng bám theo giây; độ mượt chỉ xác nhận được trên màn hình thật.
- Phiên `--mode=user` mở ở Overview và che lớp cửa sổ. Gọi `Main.overview.hide()` trước khi đo có cửa sổ.
- Chạy tối đa 3 phiên thử cùng lúc (`run.sh` tự giới hạn). Bảy phiên dùng hết 128 suất inotify của người dùng và làm DING trên phiên thật khởi động lại.
- `coexist` thấy mạng và Bluetooth thật: chỉ xem công tắc, đừng bấm. Ảnh chụp của nó có tên tệp riêng của người dùng: đừng chép vào repo.
- `coexist` tắt extension thì GNOME khởi động lại các extension đứng sau: đợi `state` đổi rồi mới xem tiếp. Thỉnh thoảng GNOME 46 bỏ lỡ lệnh bật lại ngay sau đó; bài thử ghi lại và bật lần nữa.
- RAM quá nhiễu để thấy rò nhỏ; đếm đối tượng được giải phóng (`FinalizationRegistry`). Xem cả ảnh chụp, vì lỗi bố cục không hiện trong số liệu.
- Bộ nhớ GPU mỗi lần đo lệch tới 14 MiB (một bộ đệm màn hình) và chỉ giảm sau khi dọn rác **và** có khung hình mới. So với lịch của GNOME, đo ít nhất 4 lần rồi mới kết luận.
- Đo phiên thật (`tools/live.py`) khi Claude không trả lời, bằng lệnh chạy nền: cửa sổ Claude vẽ liên tục làm gnome-shell từ 2,8% lên 6,9% CPU.
- Luôn kiểm tra fps cùng CPU, để chắc cảnh cần đo thực sự được vẽ.
- Giữ `XDG_*` riêng và `GIO_USE_VFS=local`, nếu không phiên thử sẽ đụng tới ibus hoặc để sót tệp tạm.
- Dọn rác của GNOME Shell mất 20–60 ms một lần, kể cả khi không có extension: đo từng bước của mình, đừng đo độ khựng chung; đo CPU phải dài hơn nhiều so với 10 giây.

## Ngân sách (so với không có extension)

| | Khi bật | Khi tắt hoặc dùng pin |
|---|---:|---:|
| CPU khi nghỉ | +0,3% một nhân | 0 |
| CPU khi có video bên dưới | +5% | 0 |
| RAM | +40 MB | +2 MB |
| Bộ nhớ GPU | +30 MiB | 0 (còn 6–12 MiB cho tới khi dọn rác) |
| Đĩa | 1 MB | 1 MB |

Mỗi bước trên luồng chính tối đa 10 ms. Vượt mức nào thì sửa trước khi làm tiếp.

## Tiến độ

Cả năm giai đoạn đã xong (31/12/2026): bảng hiệu năng; thanh đáy và Alt+Tab; tự trượt; giới hạn Claude; chạy bền và đo pin.

Còn chờ xem trên máy thật: độ mượt, khoá/mở màn hình, rút/cắm màn hình ngoài.

## Khẩn cấp

```bash
gsettings set org.gnome.shell disable-user-extensions true
```
