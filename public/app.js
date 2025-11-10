document.addEventListener('DOMContentLoaded', () => {
    const galleryGrid = document.getElementById('gallery-grid');
    const loadingIndicator = document.getElementById('loading');
    const bottomSentinel = document.getElementById('bottom-sentinel');

    const modal = document.getElementById('modal');
    const modalOverlay = document.getElementById('modal-overlay');
    const modalContent = document.getElementById('modal-content');
    const modalCloseBtn = document.getElementById('modal-close-btn');
    const modalDownloadBtn = document.getElementById('modal-download-btn');
    const modalActionsContainer = document.querySelector('.modal-actions');

    let isLoading = false;
    let currentPage = 1;
    let hasMore = true;

    function closeAllStatusMenus() {
        document.querySelectorAll('.status-indicator-container.menu-open').forEach(container => {
            container.classList.remove('menu-open');
        });
    }

    async function updateStatus(guid, newStatus) {
        try {
            const response = await fetch('/update-status', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ guid, newStatus })
            });

            const result = await response.json();
            if (!result.success) {
                throw new Error(result.message || 'Falha ao atualizar o status no servidor.');
            }

            const galleryItem = document.querySelector(`.gallery-item[data-guid="${guid}"]`);
            if (galleryItem) {
                galleryItem.classList.remove('is-edited', 'is-editable');
                if (newStatus === 'edited') {
                    galleryItem.classList.add('is-edited');
                } else if (newStatus === 'editable') {
                    galleryItem.classList.add('is-editable');
                }
            }
            console.log(`Status do GUID ${guid} atualizado para ${newStatus}`);
        } catch (error) {
            console.error('Erro ao atualizar status:', error);
            alert('Não foi possível atualizar o status. Verifique o console para mais detalhes.');
        }
    }

    async function fetchAndDisplayMedia(page) {
        if (isLoading || !hasMore) return;
        isLoading = true;
        loadingIndicator.classList.remove('hidden');

        try {
            const response = await fetch(`/get-album-data?page=${page}`);
            if (!response.ok) throw new Error(`Servidor respondeu com status ${response.status}`);
            
            const data = await response.json();
            if (data.items && data.items.length > 0) {
                renderMediaItems(data.items);
                currentPage++;
            } else {
                hasMore = false;
                loadingIndicator.textContent = "Fim da galeria :)";
            }
        } catch (error) {
            console.error('Erro ao carregar mídia:', error);
            loadingIndicator.textContent = `Erro: ${error.message}`;
        } finally {
            isLoading = false;
            if (hasMore) loadingIndicator.classList.add('hidden');
        }
    }

    function renderMediaItems(items) {
        const fragment = document.createDocumentFragment();
        items.forEach(item => {
            const galleryItem = document.createElement('div');
            galleryItem.classList.add('gallery-item');
            galleryItem.setAttribute('data-guid', item.id);

            if (item.status === 'edited') {
                galleryItem.classList.add('is-edited');
            } else if (item.status === 'editable') {
                galleryItem.classList.add('is-editable');
            }

            const mediaElement = item.isVideo ? document.createElement('video') : document.createElement('img');
            mediaElement.src = item.thumbnailUrl;
            if (item.isVideo) {
                galleryItem.classList.add('video');
                mediaElement.poster = item.thumbnailUrl;
            } else {
                mediaElement.alt = item.caption || 'Foto da galeria';
                mediaElement.loading = 'lazy';
            }
            mediaElement.addEventListener('click', () => openModal(item));
            galleryItem.appendChild(mediaElement);

            const statusContainer = document.createElement('div');
            statusContainer.className = 'status-indicator-container';
            
            const statusIcon = document.createElement('div');
            statusIcon.className = 'status-icon';
            
            statusIcon.addEventListener('click', (e) => {
                e.stopPropagation();
                const wasOpen = statusContainer.classList.contains('menu-open');
                closeAllStatusMenus();
                if (!wasOpen) {
                    statusContainer.classList.add('menu-open');
                }
            });

            statusContainer.appendChild(statusIcon);
            
            const statusMenu = document.createElement('div');
            statusMenu.className = 'status-menu';
            
            const statuses = [
                { key: 'edited', label: 'Marcado como Editado' },
                { key: 'editable', label: 'Marcado como Editável' },
                { key: 'none', label: 'Limpar Status' }
            ];

            statuses.forEach(status => {
                const button = document.createElement('button');
                button.className = 'status-menu-button';
                button.textContent = status.label;
                button.dataset.status = status.key;
                button.onclick = (e) => {
                    e.stopPropagation();
                    updateStatus(item.id, status.key);
                    closeAllStatusMenus(); 
                };
                statusMenu.appendChild(button);
            });
            
            statusContainer.appendChild(statusMenu);
            galleryItem.appendChild(statusContainer);

            fragment.appendChild(galleryItem);
        });
        galleryGrid.appendChild(fragment);
    }
    
    function openModal(item) {
        modalContent.innerHTML = ''; 

        if (item.isVideo) {
            const video = document.createElement('video');
            video.src = item.fullUrl;
            video.controls = true;
            video.autoplay = true;
            video.loop = true;
            modalContent.appendChild(video);
        } else {
            const img = document.createElement('img');
            img.src = item.fullUrl;
            img.alt = item.caption || 'Foto da galeria';
            modalContent.appendChild(img);
        }
        
        modalDownloadBtn.href = item.fullUrl;
        const fileName = item.fullUrl.substring(item.fullUrl.lastIndexOf('/') + 1).split('?')[0];
        modalDownloadBtn.setAttribute('download', fileName);

        modalActionsContainer.querySelectorAll('.status-btn').forEach(btn => btn.remove());

        document.body.classList.add('modal-open');
        modal.classList.add('active');
    }

    function closeModal() {
        const video = modalContent.querySelector('video');
        if (video) video.pause();

        document.body.classList.remove('modal-open');
        modal.classList.remove('active');
    }

    window.addEventListener('click', () => {
        closeAllStatusMenus();
    });

    modalCloseBtn.addEventListener('click', closeModal);
    modalOverlay.addEventListener('click', closeModal);
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.classList.contains('active')) {
            closeModal();
        }
    });

    const observer = new IntersectionObserver(entries => {
        if (entries[0].isIntersecting) {
            fetchAndDisplayMedia(currentPage);
        }
    }, { rootMargin: '800px' });

    observer.observe(bottomSentinel);

    fetchAndDisplayMedia(currentPage);
});