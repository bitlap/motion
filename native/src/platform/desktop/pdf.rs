//! WebView2 不能把 PDF 解码为图片，使用系统渲染器在内存中读取第一页。
use windows::{
    core::Result,
    Data::Pdf::{PdfDocument, PdfPageRenderOptions},
    Storage::Streams::{
        Buffer, DataReader, DataWriter, InMemoryRandomAccessStream, InputStreamOptions,
    },
    Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
};

pub(crate) fn thumbnail(bytes: &[u8]) -> Result<Vec<u8>> {
    // 在阻塞线程内配对初始化与释放，所有流和页面先于线程环境销毁。
    unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { RoUninitialize() };
        }
    }
    let _apartment = Apartment;
    let input = InMemoryRandomAccessStream::new()?;
    let writer = DataWriter::new()?;
    writer.WriteBytes(bytes)?;
    input.WriteAsync(&writer.DetachBuffer()?)?.join()?;
    input.Seek(0)?;
    let document = PdfDocument::LoadFromStreamAsync(&input)?.join()?;
    let page = document.GetPage(0)?;
    let size = page.Size()?;
    let scale = 192.0 / size.Width.max(size.Height);
    let options = PdfPageRenderOptions::new()?;
    options.SetDestinationWidth((size.Width * scale).round().clamp(1.0, 192.0) as u32)?;
    options.SetDestinationHeight((size.Height * scale).round().clamp(1.0, 192.0) as u32)?;
    let output = InMemoryRandomAccessStream::new()?;
    page.RenderWithOptionsToStreamAsync(&output, &options)?
        .join()?;
    page.Close()?;
    output.Seek(0)?;
    let length = output.Size()?.min(512 * 1024) as u32;
    let buffer = output
        .ReadAsync(&Buffer::Create(length)?, length, InputStreamOptions::None)?
        .join()?;
    let mut png = vec![0; length as usize];
    DataReader::FromBuffer(&buffer)?.ReadBytes(&mut png)?;
    Ok(png)
}
