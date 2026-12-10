#import <UIKit/UIKit.h>

extern void guitarist_gpui_ios_main(void);

int main(int argc, char *argv[]) {
    @autoreleasepool {
        (void)argc;
        (void)argv;
        guitarist_gpui_ios_main();
        return 0;
    }
}
