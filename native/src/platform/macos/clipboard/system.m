#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>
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

// 只记录窗口和焦点元素的身份，不读取输入内容。应用未提供可靠焦点时保留手动复制。
#ifdef MOTION_DIRECT_PASTE
static NSArray *focusedTarget(pid_t pid, AXError *error) {
    *error = kAXErrorFailure;
    if (pid <= 0 || !motion_clip_access(false)) return nil;
    AXUIElementRef app = AXUIElementCreateApplication(pid);
    if (!app) return nil;
    AXUIElementSetMessagingTimeout(app, 0.08);
    CFTypeRef window = NULL, field = NULL;
    *error = AXUIElementCopyAttributeValue(app, kAXFocusedWindowAttribute, &window);
    if (*error == kAXErrorSuccess && window) {
        *error = AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute, &field);
    }
    CFRelease(app);
    id win = CFBridgingRelease(window), focus = CFBridgingRelease(field);
    if (!win || !focus || CFGetTypeID(window) != AXUIElementGetTypeID() ||
        CFGetTypeID(field) != AXUIElementGetTypeID()) return nil;
    return @[@(pid), win, focus];
}
#endif

CFTypeRef motion_clip_capture(void) {
#ifdef MOTION_DIRECT_PASTE
    @autoreleasepool {
        AXError error;
        pid_t pid = NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
        return CFBridgingRetain(focusedTarget(pid, &error));
    }
#else
    return NULL;
#endif
}

void motion_clip_release(CFTypeRef target) { CFRelease(target); }

// 返回值只表示系统事件已投递，目标应用是否接收文本由对方决定。
bool motion_clip_paste(CFTypeRef target, NSInteger version, bool *pending) {
    *pending = false;
#ifdef MOTION_DIRECT_PASTE
    @autoreleasepool {
        NSArray *original = (__bridge NSArray *)target;
        if (!original || NSPasteboard.generalPasteboard.changeCount != version) return false;
        pid_t pid = [original[0] intValue];
        pid_t front = NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
        if (front != pid) {
            // 浮层让出焦点时系统可能仍报告 Motion。若已切到第三个应用，立即取消。
            *pending = front == 0 || front == getpid();
            return false;
        }
        AXError error;
        NSArray *current = focusedTarget(pid, &error);
        if (!current) {
            *pending = error == kAXErrorCannotComplete || error == kAXErrorNoValue;
            return false;
        }
        if (![original isEqualToArray:current]) return false;
        CGEventRef down = CGEventCreateKeyboardEvent(NULL, 9, true);
        CGEventRef up = CGEventCreateKeyboardEvent(NULL, 9, false);
        bool sent = down && up && NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier == pid &&
                    NSPasteboard.generalPasteboard.changeCount == version;
        if (sent) {
            CGEventSetFlags(down, kCGEventFlagMaskCommand);
            CGEventSetFlags(up, kCGEventFlagMaskCommand);
            CGEventPostToPid(pid, down);
            CGEventPostToPid(pid, up);
        }
        if (down) CFRelease(down);
        if (up) CFRelease(up);
        return sent;
    }
#else
    (void)target;
    (void)version;
    return false;
#endif
}

// 系统快捷键和全局快捷键可能同时响应，不能只依赖注册返回值。
bool motion_clip_system_key(const char *code, bool ctrl, bool alt, bool shift, bool cmd) {
    @autoreleasepool {
        static const UInt32 letters[] = {0,11,8,2,14,3,5,4,34,38,40,37,46,45,31,35,12,15,1,17,32,9,13,7,16,6};
        static const UInt32 digits[] = {29,18,19,20,21,23,22,26,28,25};
        static const UInt32 functions[] = {122,120,99,118,96,97,98,100,101,109,103,111,105,107,113,106,64,79,80};
        UInt32 key;
        if (strlen(code)==4 && !strncmp(code,"Key",3) && code[3]>='A' && code[3]<='Z') key=letters[code[3]-'A'];
        else if (strlen(code)==6 && !strncmp(code,"Digit",5) && isdigit(code[5])) key=digits[code[5]-'0'];
        else if (!strcmp(code,"Space")) key=kVK_Space;
        else if (*code=='F' && atoi(code+1)>=1 && atoi(code+1)<=19) key=functions[atoi(code+1)-1];
        else return false;
        UInt32 mods = (ctrl ? controlKey : 0) | (alt ? optionKey : 0) |
                      (shift ? shiftKey : 0) | (cmd ? cmdKey : 0);
        CFArrayRef hotkeys = NULL;
        if (CopySymbolicHotKeys(&hotkeys) != noErr) return false;
        for (NSDictionary *item in CFBridgingRelease(hotkeys)) {
            if ([item[(__bridge NSString *)kHISymbolicHotKeyEnabled] boolValue] &&
                [item[(__bridge NSString *)kHISymbolicHotKeyCode] unsignedIntValue] == key &&
                [item[(__bridge NSString *)kHISymbolicHotKeyModifiers] unsignedIntValue] == mods) return true;
        }
        return false;
    }
}

bool motion_clip_paste_running(void) {
    return [NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.wiheads.paste"].count > 0;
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
        if (@available(macOS 10.15, *)) {
            VNRecognizeTextRequest *request = [VNRecognizeTextRequest new];
            request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
            if (@available(macOS 11.0, *)) request.recognitionLanguages = @[@"zh-Hans", @"en-US"];
            request.usesLanguageCorrection = NO;
            // 某些设备无法初始化硬件推理，先换用 CPU，最后才降级到快速模型。
            BOOL recognized = [handler performRequests:@[request] error:nil];
            if (!recognized) {
                if (@available(macOS 14.0, *)) {
                    NSDictionary *stages = [request supportedComputeStageDevicesAndReturnError:nil];
                    for (VNComputeStage stage in stages) {
                        for (id device in stages[stage]) {
                            if ([device isKindOfClass:NSClassFromString(@"MLCPUComputeDevice")]) {
                                [request setComputeDevice:device forComputeStage:stage];
                                break;
                            }
                        }
                    }
                    recognized = [handler performRequests:@[request] error:nil];
                }
            }
            if (!recognized) {
                request = [VNRecognizeTextRequest new];
                request.recognitionLevel = VNRequestTextRecognitionLevelFast;
                request.usesLanguageCorrection = NO;
                if (![handler performRequests:@[request] error:nil]) return NULL;
            }
            NSMutableArray *lines = [NSMutableArray array];
            for (VNRecognizedTextObservation *row in request.results) {
                NSString *text = [row topCandidates:1].firstObject.string;
                if (text.length) [lines addObject:text];
            }
            return strdup([lines componentsJoinedByString:@"\n"].UTF8String);
        }
        return NULL;
    }
}
void motion_clip_free(char *text) { free(text); }
