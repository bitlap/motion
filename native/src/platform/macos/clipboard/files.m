#import <AppKit/AppKit.h>

// Finder 每个文件占一个粘贴板项。沿用单个 URL 的存储格式，路径里的换行由 URL 编码。
static NSURL *localFile(NSString *value) {
    NSURL *url = value.length ? [NSURL URLWithString:value] : nil;
    if (!url.isFileURL || ![url.path hasPrefix:@"/"] || url.user || url.password ||
        (url.host.length && ![url.host.lowercaseString isEqualToString:@"localhost"])) return nil;
    return url;
}

char *motion_clip_files(NSPasteboard *board) {
    NSArray *items = board.pasteboardItems;
    if (!items.count || items.count > 1000) return NULL;
    NSMutableArray *urls = [NSMutableArray array];
    NSUInteger size = 0;
    for (NSPasteboardItem *item in items) {
        NSURL *url = localFile([item stringForType:NSPasteboardTypeFileURL]);
        if (!url || (size += url.absoluteString.length + 1) > 2 * 1024 * 1024) return NULL;
        [urls addObject:url.absoluteString];
    }
    return strdup([urls componentsJoinedByString:@"\n"].UTF8String);
}

static NSArray<NSURL *> *fileList(const char *text) {
    NSArray *lines = [[NSString stringWithUTF8String:text] componentsSeparatedByString:@"\n"];
    if (!lines.count || lines.count > 1000) return nil;
    NSMutableArray *urls = [NSMutableArray array];
    for (NSString *line in lines) {
        NSURL *url = localFile(line);
        if (!url) return nil;
        [urls addObject:url];
    }
    return urls;
}

bool motion_clip_write_files(NSPasteboard *board, const char *text) {
    NSMutableArray *items = [NSMutableArray array];
    for (NSURL *url in fileList(text)) {
        NSPasteboardItem *item = [NSPasteboardItem new];
        [item setString:url.absoluteString forType:NSPasteboardTypeFileURL];
        [item setString:@"1" forType:@"org.bitlap.motion.clipboard-replay"];
        [items addObject:item];
    }
    if (!items.count) return false;
    [board clearContents];
    return [board writeObjects:items];
}

@interface MotionClipSource : NSObject <NSDraggingSource>
@property (nonatomic, weak) NSView *origin;
@end
@implementation MotionClipSource
- (NSDragOperation)draggingSession:(NSDraggingSession *)session sourceOperationMaskForDraggingContext:(NSDraggingContext)context {
    (void)session;
    (void)context;
    return NSDragOperationCopy;
}
// AppKit 接管拖放后，WebKit 不再收到原始的 mouseUp。只补给起点视图，
// 让下一次拖拽正常开始，不向接收方发送鼠标事件。
- (void)draggingSession:(NSDraggingSession *)session endedAtPoint:(NSPoint)point operation:(NSDragOperation)operation {
    (void)session;
    (void)operation;
    NSView *view = self.origin;
    self.origin = nil;
    NSWindow *window = view.window;
    if (!window) return;
    [view mouseUp:[NSEvent mouseEventWithType:NSEventTypeLeftMouseUp
        location:[window convertPointFromScreen:point] modifierFlags:NSEvent.modifierFlags
        timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber
        context:nil eventNumber:0 clickCount:0 pressure:0]];
}
@end

// 原文件只提供引用。截图临时导出到独立目录，给接收方留出异步读取的时间。
static NSArray<NSURL *> *exportImage(const uint8_t *bytes, size_t length) {
    NSURL *root = [NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES];
    NSURL *dir = [root URLByAppendingPathComponent:NSUUID.UUID.UUIDString isDirectory:YES];
    NSFileManager *fm = NSFileManager.defaultManager;
    if (![fm createDirectoryAtURL:dir withIntermediateDirectories:NO
                       attributes:@{NSFilePosixPermissions: @0700} error:nil]) return nil;
    NSURL *url = [dir URLByAppendingPathComponent:[NSString stringWithFormat:@"Motion-%@.png", dir.lastPathComponent]];
    NSData *data = [NSData dataWithBytesNoCopy:(void *)bytes length:length freeWhenDone:NO];
    BOOL ok = [data writeToURL:url atomically:YES];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 600 * NSEC_PER_SEC),
                   dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        [fm removeItemAtURL:dir error:nil];
    });
    return ok ? @[url] : nil;
}

bool motion_clip_drag(NSView *view, const char *text, const uint8_t *bytes, size_t length) {
    NSWindow *window = view.window;
    if (!window || !(NSEvent.pressedMouseButtons & 1)) return false;
    NSArray *urls = length ? exportImage(bytes, length) : fileList(text);
    if (!urls.count || !(NSEvent.pressedMouseButtons & 1)) return false;
    NSPoint location = window.mouseLocationOutsideOfEventStream;
    NSPoint point = [view convertPoint:location fromView:nil];
    NSMutableArray *items = [NSMutableArray array];
    NSImage *icon = [NSImage imageNamed:NSImageNameMultipleDocuments];
    if (length) icon = [[NSImage alloc] initWithData:[NSData dataWithBytes:bytes length:length]];
    CGFloat scale = 64 / MAX(1, MAX(icon.size.width, icon.size.height));
    NSSize size = NSMakeSize(icon.size.width * scale, icon.size.height * scale);
    for (NSURL *url in urls) {
        NSDraggingItem *item = [[NSDraggingItem alloc] initWithPasteboardWriter:url];
        [item setDraggingFrame:NSMakeRect(point.x - size.width/2, point.y - size.height/2, size.width, size.height)
                      contents:icon];
        [items addObject:item];
    }
    // WebKit 的异步消息到达时 currentEvent 可能已改变。
    NSEvent *event = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDragged location:location
         modifierFlags:NSEvent.modifierFlags timestamp:NSProcessInfo.processInfo.systemUptime
         windowNumber:window.windowNumber context:nil eventNumber:0 clickCount:1 pressure:1];
    static MotionClipSource *source;
    if (!source) source = [MotionClipSource new];
    source.origin = view;
    NSDraggingSession *session = [view beginDraggingSessionWithItems:items event:event source:source];
    session.draggingFormation = NSDraggingFormationStack;
    return session != nil;
}
