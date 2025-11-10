const express = require('express');
const fetch = require('node-fetch');
const fs = require('fs'); // Módulo File System do Node.js
const path = require('path'); // Módulo Path para lidar com caminhos de arquivo

const app = express();
const port = 3000;

// Middlewares
app.use(express.static('public')); // Para servir os arquivos do frontend (HTML, CSS, JS)
app.use(express.json()); // Para parsear o corpo de requisições POST com JSON

// --- Configuração e Cache ---
const BATCH_SIZE = 96; // Itens por página
const CACHE_DURATION_MS = 1000 * 60 * 180; // Cache de 15 minutos para os metadados do iCloud
let albumCache = {
    metadata: [],
    lastFetched: null,
    totalItems: 0
};

// --- Lógica de Persistência com Arquivo JSON ---
const STATUS_FILE_PATH = path.join(__dirname, 'status_data.json');
let statusData = { edited: new Set(), editable: new Set() };

/**
 * Lê o arquivo status_data.json e carrega os GUIDs para a memória (em Sets para performance).
 */
function loadStatusData() {
    try {
        if (fs.existsSync(STATUS_FILE_PATH)) {
            const fileContent = fs.readFileSync(STATUS_FILE_PATH, 'utf-8');
            const parsedData = JSON.parse(fileContent);
            statusData.edited = new Set(parsedData.edited || []);
            statusData.editable = new Set(parsedData.editable || []);
            console.log(`[STATUS] Dados de status carregados. ${statusData.edited.size} editados, ${statusData.editable.size} editáveis.`);
        } else {
            console.log('[STATUS] Arquivo status_data.json não encontrado. Criando um novo.');
            saveStatusData(); // Cria o arquivo com listas vazias
        }
    } catch (error) {
        console.error('[STATUS] Erro ao carregar status_data.json:', error);
    }
}

/**
 * Salva o estado atual dos GUIDs de status de volta para o arquivo status_data.json.
 */
function saveStatusData() {
    try {
        const dataToSave = {
            edited: Array.from(statusData.edited),
            editable: Array.from(statusData.editable)
        };
        // Usa JSON.stringify com formatação para que o arquivo seja legível por humanos
        fs.writeFileSync(STATUS_FILE_PATH, JSON.stringify(dataToSave, null, 2));
        console.log('[STATUS] Dados de status salvos no arquivo.');
    } catch (error) {
        console.error('[STATUS] Erro ao salvar status_data.json:', error);
    }
}

// Carrega os dados de status assim que o servidor inicia
loadStatusData();


/**
 * Busca os metadados do álbum do iCloud, usando um cache para evitar requisições repetidas.
 */
async function getAlbumMetadata() {
    const now = new Date();
    if (albumCache.metadata.length === 0 || (now - albumCache.lastFetched > CACHE_DURATION_MS)) {
        console.log('[BACKEND] Cache vazio ou expirado. Buscando e ordenando metadados do iCloud...');
        const albumId = 'B165oqs3quVyKKY';
        const host = 'p163-sharedstreams.icloud.com';
        const streamUrl = `https://${host}/${albumId}/sharedstreams/webstream`;
        const commonHeaders = { 'Origin': 'https://www.icloud.com', 'Referer': 'https://www.icloud.com/', 'Accept': 'application/json', 'Content-Type': 'text/plain', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36' };
        
        const response = await fetch(streamUrl, { method: 'POST', headers: commonHeaders, body: JSON.stringify({ "streamCtag": null }) });
        if (!response.ok) throw new Error(`[CACHE] iCloud respondeu com status: ${response.status}`);
        
        const data = await response.json();
        if (!data || !data.photos) throw new Error('[CACHE] Resposta do iCloud não contém a propriedade "photos".');

        data.photos.sort((a, b) => {
        const batchDateDiff = new Date(b.batchDateCreated) - new Date(a.batchDateCreated);
            if (batchDateDiff !== 0) {
                return batchDateDiff;
            }
            return new Date(b.dateCreated) - new Date(a.dateCreated);
        });
        
        albumCache.metadata = data.photos;
        albumCache.lastFetched = now;
        albumCache.totalItems = data.photos.length;
        console.log(`[BACKEND] Cache populado e ordenado com ${albumCache.totalItems} itens.`);
    } else {
        console.log('[BACKEND] Usando metadados do cache.');
    }
    return albumCache;
}

// --- ROTA DE ATUALIZAÇÃO DE STATUS (NOVA) ---
app.post('/update-status', (req, res) => {
    const { guid, newStatus } = req.body;

    if (!guid || !['edited', 'editable', 'none'].includes(newStatus)) {
        return res.status(400).json({ success: false, message: 'GUID e newStatus (edited, editable, none) são obrigatórios.' });
    }

    console.log(`[STATUS] Atualizando GUID ${guid} para o status '${newStatus}'`);

    // Limpa o GUID de todas as listas para garantir que ele tenha apenas um status
    statusData.edited.delete(guid);
    statusData.editable.delete(guid);

    // Adiciona à lista correta, se aplicável
    if (newStatus === 'edited') {
        statusData.edited.add(guid);
    } else if (newStatus === 'editable') {
        statusData.editable.add(guid);
    }

    saveStatusData(); // Persiste a mudança no arquivo JSON
    res.json({ success: true, message: 'Status atualizado com sucesso.' });
});

// --- ROTA PRINCIPAL PARA OBTER OS DADOS DA GALERIA ---
app.get('/get-album-data', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        console.log(`-----------------------------------`);
        console.log(`[BACKEND] Requisição recebida para a página: ${page}`);

        const { metadata, totalItems } = await getAlbumMetadata();

        const startIndex = (page - 1) * BATCH_SIZE;
        const endIndex = startIndex + BATCH_SIZE;
        const pageMetadata = metadata.slice(startIndex, endIndex);

        if (pageMetadata.length === 0) {
            return res.json({ items: [], total: totalItems });
        }

        const photoGuids = pageMetadata.map(p => p.photoGuid);
        
        const albumId = 'B165oqs3quVyKKY';
        const host = 'p163-sharedstreams.icloud.com';
        const assetUrl = `https://${host}/${albumId}/sharedstreams/webasseturls`;
        const commonHeaders = { 'Origin': 'https://www.icloud.com', 'Referer': 'https://www.icloud.com/', 'Accept': 'application/json', 'Content-Type': 'text/plain', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36' };

        const assetResponse = await fetch(assetUrl, { method: 'POST', headers: commonHeaders, body: JSON.stringify({ photoGuids }) });
        if (!assetResponse.ok) throw new Error(`[ETAPA 2] iCloud respondeu com status: ${assetResponse.status}`);
        const assetData = await assetResponse.json();
        if (!assetData.items) throw new Error('[ETAPA 2] Resposta do iCloud não contém a propriedade "items".');

        const urlMap = {};
        for (const checksum in assetData.items) {
            const item = assetData.items[checksum];
            const locationData = assetData.locations[item.url_location];
            if (locationData && locationData.hosts && locationData.hosts.length > 0) {
                const path = item.url_path.startsWith('/') ? item.url_path.substring(1) : item.url_path;
                const fullUrl = `${locationData.scheme}://${locationData.hosts[0]}/${path}`;
                urlMap[checksum] = fullUrl;
            }
        }
        
        const combinedData = pageMetadata.map(photoMeta => {
            const derivatives = photoMeta.derivatives;
            let thumbnailChecksum = null, fullChecksum = null;
            if (photoMeta.mediaAssetType === 'video') {
                thumbnailChecksum = derivatives['PosterFrame']?.checksum || derivatives['360p']?.checksum;
                fullChecksum = derivatives['720p']?.checksum || derivatives['360p']?.checksum;
            } else {
                const sortedKeys = Object.keys(derivatives).sort((a, b) => parseInt(a) - parseInt(b));
                if(sortedKeys.length > 0) {
                    thumbnailChecksum = derivatives[sortedKeys[0]]?.checksum;
                    fullChecksum = derivatives[sortedKeys[sortedKeys.length - 1]]?.checksum;
                }
            }
            const thumbUrl = urlMap[thumbnailChecksum], fullUrl = urlMap[fullChecksum];
            
            // Determina o status do item a partir dos dados em memória
            let status = 'none';
            if (statusData.edited.has(photoMeta.photoGuid)) {
                status = 'edited';
            } else if (statusData.editable.has(photoMeta.photoGuid)) {
                status = 'editable';
            }

            return { 
                id: photoMeta.photoGuid, 
                isVideo: photoMeta.mediaAssetType === 'video', 
                caption: photoMeta.caption || '', 
                thumbnailUrl: thumbUrl || fullUrl, 
                fullUrl: fullUrl || thumbUrl,
                width: parseInt(photoMeta.width) || 1,
                height: parseInt(photoMeta.height) || 1,
                status: status // Inclui o status na resposta para o frontend
            };
        });

        const finalData = combinedData.filter(item => item.fullUrl);
        console.log(`[BACKEND] Enviando ${finalData.length} itens para o frontend.`);
        res.json({ items: finalData, total: totalItems });

    } catch (error) {
        console.error('[BACKEND] Erro crítico no processo:', error);
        res.status(500).json({ error: 'Falha ao buscar e processar dados do álbum.' });
    }
});


// Inicia o servidor
app.listen(port, () => {
    console.log(`Servidor rodando em http://localhost:${port}`);
});