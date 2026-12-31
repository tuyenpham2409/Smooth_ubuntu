# Smooth_ubuntu

Thanh kính ở mép dưới cho Ubuntu 24.04 (GNOME Shell 46, Wayland), lấy ý tưởng từ [Smooth](https://github.com/fursonek/smooth) trên Windows. Nhẹ, chạy hoàn toàn trên máy, tự tắt khi dùng pin.

![Thanh kính và bảng hiệu năng](docs/images/man-hinh.webp)

*Ảnh chụp trong phiên thử; hình nền, bài hát và mọi số liệu trong ảnh đều là mẫu.*

## Có gì

![Ba cụm của thanh](docs/images/thanh.webp)

- **Ứng dụng:** ứng dụng ghim và đang chạy, thay cho dock. Kéo để sắp xếp hoặc ghim.
- **Nhạc:** ảnh bìa, tên bài, sóng nhạc; đưa chuột vào để hiện nút điều khiển. Chỉ có khi đang mở trình phát.
- **Chỉ số máy:** CPU, RAM, nhiệt độ. Bấm vào để xem từng nhân, GPU, VRAM, mạng, đĩa, pin, quạt và chương trình dùng nhiều nhất.
- **Giới hạn của Claude (tuỳ chọn):** mức dùng 5 giờ và 7 ngày, giờ làm mới.
- **Alt+Tab** với ảnh xem trước lớn.

Thanh trên của GNOME giữ nguyên. Khi có cửa sổ che, thanh tự trượt xuống để cửa sổ dùng hết chỗ; đẩy chuột xuống mép dưới để gọi lên.

| Bảng hiệu năng | Alt+Tab |
|---|---|
| <img src="docs/images/bang.webp" width="300" alt="Bảng hiệu năng"> | <img src="docs/images/alt-tab.webp" width="560" alt="Alt+Tab với ảnh lớn"> |

## Cài đặt

Cần Ubuntu 24.04 với GNOME Shell 46. Không cần quyền root.

```bash
git clone https://github.com/tuyenpham2409/Smooth_ubuntu.git && cd Smooth_ubuntu
tools/install.sh            # rồi đăng xuất/đăng nhập một lần
tools/install.sh --claude   # như trên, thêm phần báo giới hạn vào Claude Code
tools/install.sh --remove   # gỡ hết
```

## Cách dùng

- **Bật/tắt:** Super+G, công tắc trong bảng hiệu năng, hoặc nút Smooth trong Quick Settings. Tắt thì dock trở lại.
- **Dùng pin:** thanh luôn tắt; cắm sạc lại thì tự hiện sau 2–3 giây.
- **Tuỳ chỉnh:** bấm chỉ số máy rồi bấm răng cưa: cỡ biểu tượng, độ trong của kính, tự trượt, Alt+Tab.

## Nặng bao nhiêu

Phần tăng thêm so với khi không có extension, đo trong phiên thử hai màn hình (1440p và 1080p):

| | CPU (một nhân) | RAM | Bộ nhớ GPU |
|---|---:|---:|---:|
| Thanh bật, để yên | +0,2% | dưới 1 MB | 12 MiB |
| Đang phát nhạc | +1,4% | dưới 3 MB | 12 MiB |
| Mở bảng hiệu năng | +2,2% | 4–11 MB | 20 MiB |

Đo từ pin, thanh làm cả máy tốn thêm 0,05–0,08 W trên 6,84 W, ngang mức sai số.

## Riêng tư

- Không kết nối mạng, không dùng thư viện mạng; ảnh bìa nhạc chỉ nhận tệp trên máy.
- Phần báo giới hạn Claude chỉ ghi phần trăm và giờ làm mới vào một tệp trên máy. Nó không đọc khoá đăng nhập và không gọi API.

## Giới hạn

- Mới chạy trên một máy (AMD Ryzen 5 4500U). Nhiệt độ và GPU đọc theo driver của AMD; máy khác có thể hiện "–" ở vài ô.
- GNOME nạp lại mã extension khi đăng nhập, nên mỗi lần cập nhật phải đăng xuất một lần.

Nếu có trục trặc, tắt mọi extension bằng lệnh này, dùng được cả từ TTY:

```bash
gsettings set org.gnome.shell disable-user-extensions true
```

## Tài liệu

- [Thiết kế, số đo và nguồn](docs/KE-HOACH.md)
- [Quy ước khi sửa mã](CLAUDE.md)
