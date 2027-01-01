#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Vision/Vision.h>
#import <ImageIO/ImageIO.h>

bool motion_clip_access(bool request) {
#ifdef MOTION_DIRECT_PASTE
    bool trusted = AXIsProcessTrusted();
    if (!request || trusted) return trusted;
    // 先让系统将当前应用加入辅助功能列表。曾拒绝时系统可能不再弹窗。
    NSDictionary *options = @{(__bridge NSString *)kAXTrustedCheckOptionPrompt: @YES};
    if (AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)options)) return true;
    NSURL *pane = [NSURL URLWithString:@"x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"];
    [NSWorkspace.sharedWorkspace openURL:pane];
    return false;
#else
    (void)request;
    return false;
#endif
}

pid_t motion_clip_target(void) {
    return NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
}

// 非激活浮层收回键盘焦点之后，仍需核对前台应用和剪贴板版本。只向原进程发送一次粘贴。
void motion_clip_paste(pid_t target, NSInteger version) {
#ifdef MOTION_DIRECT_PASTE
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 75 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        if (target <= 0 || motion_clip_target() != target ||
            NSPasteboard.generalPasteboard.changeCount != version || !motion_clip_access(false)) return;
        CGEventRef down = CGEventCreateKeyboardEvent(NULL, 9, true);
        CGEventRef up = CGEventCreateKeyboardEvent(NULL, 9, false);
        if (down && up) {
            CGEventSetFlags(down, kCGEventFlagMaskCommand);
            CGEventSetFlags(up, kCGEventFlagMaskCommand);
            CGEventPostToPid(target, down);
            CGEventPostToPid(target, up);
        }
        if (down) CFRelease(down);
        if (up) CFRelease(up);
    });
#else
    (void)target;
    (void)version;
#endif
}

// 系统 Vision 在后台串行识别，采样后再解码，避免大截图占满内存。
char *motion_clip_ocr(const uint8_t *bytes, size_t length) {
    @autoreleasepool {
        NSData *data = [NSData dataWithBytesNoCopy:(void *)bytes length:length freeWhenDone:NO];
        CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
        if (!source) return NULL;
        NSDictionary *options = @{(__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
                                  (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize: @2048};
        CGImageRef image = CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)options);
        CFRelease(source);
        if (!image) return NULL;
        VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:image options:@{}];
        CGImageRelease(image);
        VNRecognizeTextRequest *request = [VNRecognizeTextRequest new];
        request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
        if (@available(macOS 11.0, *)) request.recognitionLanguages = @[@"zh-Hans", @"en-US"];
        request.usesLanguageCorrection = NO;
        if (![handler performRequests:@[request] error:nil]) return NULL;
        NSMutableArray *lines = [NSMutableArray array];
        for (VNRecognizedTextObservation *row in request.results) {
            NSString *text = [row topCandidates:1].firstObject.string;
            if (text.length) [lines addObject:text];
        }
        return strdup([lines componentsJoinedByString:@"\n"].UTF8String);
    }
}
void motion_clip_free(char *text) { free(text); }
